#!/usr/bin/env bun
/**
 * Generates the parts of the remote-worker protocol's published documents
 * that the code decides, so they cannot drift from it:
 *
 * - `docs/remote/openapi.json`: the executor's HTTP surface as OpenAPI 3.1,
 *   every message emitted from `lib/remote/schemas.ts` with the management
 *   API's schema builder;
 * - `docs/remote/PROTOCOL.md`'s transcripts: real exchanges with
 *   `createRemoteExecutor()`, under a frozen clock so every byte (each
 *   signature included) is the same on every run;
 * - its Appendix V: known-answer vectors for the HTTP signature, the
 *   re-attach signature, the handshake's `secretHash`, the text frame
 *   (from `__tests__/remote/fixtures/text-frame-vectors.json`) and the
 *   binary frame, MAC'd and sealed, with the session's HKDF keys (from
 *   `__tests__/remote/fixtures/binary-frame-vectors.json`).
 *
 * ```bash
 * bun scripts/generate-remote-spec.ts           # rewrite them
 * bun scripts/generate-remote-spec.ts --check   # exit 1 if any is stale
 * bun scripts/generate-remote-spec.ts --dir <d> # another docs/remote copy
 * ```
 *
 * `__tests__/remote/remote-spec.test.ts` runs `--check` and fails while a
 * file is stale. Every signature vector is also checked here with an HMAC
 * from `node:crypto`, written apart from the signer.
 */

import type { BinaryVectors } from "./generate-binary-vectors";
import { Buffer } from "node:buffer";
import {
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
} from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import type { JsonSchema } from "../lib/api/schema/validate";
import { toJsonSchema } from "../lib/api/schema/builder";
import {
  REMOTE_HEADERS,
  REMOTE_OPS,
  REMOTE_PROBLEM_CODES,
  WORKER_PROTOCOL_FEATURES,
  WORKER_PROTOCOL_VERSION,
} from "../lib/remote/constants";
import { createRemoteExecutor } from "../lib/remote/executor/executor";
import {
  REATTACH_QUERY,
  reattachSignedBase,
  STREAM_ACCEPT,
} from "../lib/remote/protocol/http-stream";
import {
  SESSION_MAGIC,
  SESSION_OPEN,
  SESSION_QUERY,
} from "../lib/remote/protocol/sse-session";
import * as schemas from "../lib/remote/schemas";
import { signEnvelope } from "../lib/remote/signing";

/** Where the published documents live. */
export const DEFAULT_DIR = new URL("../docs/remote/", import.meta.url).pathname;

/** The frame vectors the text-frame part of Appendix V is read from. */
const FRAME_VECTORS = new URL(
  "../__tests__/remote/fixtures/text-frame-vectors.json",
  import.meta.url,
).pathname;

/** The binary frame vectors the rest of Appendix V is read from. */
const BINARY_VECTORS = new URL(
  "../__tests__/remote/fixtures/binary-frame-vectors.json",
  import.meta.url,
).pathname;

/** The instant every transcript and vector is made at: 2026-09-21T14:13:20Z. */
const FROZEN_MS = 1_790_000_000_000;

/** The secret the transcripts and the signature vectors use. */
const SECRET = "example-secret-at-least-32-bytes-long";

/** Where the transcripts' executor is mounted. */
const URL_BASE = "https://executor.example.com/bun-jobs";

/** The runtime the transcripts' handshake reports, whatever Bun runs them. */
const RUNTIME = "Bun/1.5.0";

/* --- OpenAPI ------------------------------------------------------------- */

/** A schema export's component name: `InvokeEnvelopeSchema` → `InvokeEnvelope`. */
function componentName(exportName: string): string {
  return exportName.replace(/Schema$/, "");
}

/** Every schema `lib/remote/schemas.ts` exports, by component name, sorted. */
function components(): Record<string, JsonSchema> {
  const out: [string, JsonSchema][] = [];
  for (const [name, value] of Object.entries(schemas)) {
    if (
      name.endsWith("Schema") &&
      typeof value === "object" &&
      value !== null &&
      "~standard" in value
    ) {
      out.push([
        componentName(name),
        toJsonSchema(value as Parameters<typeof toJsonSchema>[0], {
          inlineRoot: true,
        }),
      ]);
    }
  }
  out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(out);
}

/** A `$ref` to a component. */
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/** The component name of an envelope `op`'s schema. */
function envelopeComponent(op: string): string {
  const table = schemas.REMOTE_ENVELOPE_SCHEMAS as Record<string, unknown>;
  for (const [name, value] of Object.entries(schemas)) {
    if (value === table[op]) {
      return componentName(name);
    }
  }
  throw new Error(`No exported schema for the envelope op "${op}"`);
}

/** The executor's HTTP surface as an OpenAPI 3.1 document. */
export function renderOpenApi(): Record<string, unknown> {
  const header = (name: string, description: string, required = false) => ({
    name,
    in: "header",
    required,
    description,
    schema: { type: "string" },
  });
  const protocolHeader = header(
    REMOTE_HEADERS.protocol,
    `The protocol version the sender chose. This document describes version ${WORKER_PROTOCOL_VERSION}.`,
  );
  const idHeader = (required: boolean) =>
    header(
      REMOTE_HEADERS.id,
      "The envelope's id: unique per request, transport retries included. Required, and signed, on a bodyless request; on a POST it equals the body's `id`.",
      required,
    );
  const signatureHeader = (required: boolean) =>
    header(
      REMOTE_HEADERS.signature,
      '`t=<unix seconds>,v1=<hex HMAC-SHA256>`, over `t "." d "." body` (`d` is `q` for a request, `r` for a response), or `t ".q." id` for a bodyless request. See PROTOCOL.md, "Signing".',
      required,
    );
  const signedAnswer = {
    [REMOTE_HEADERS.signature]: {
      description:
        "The answer's signature, as a response (`r`). Present on every answer to an authenticated request, absent on a refusal.",
      schema: { type: "string" },
    },
    [REMOTE_HEADERS.id]: {
      description: "The request's `bun-jobs-id`, echoed.",
      schema: { type: "string" },
    },
  };
  const problem = (description: string) => ({
    description,
    content: { "application/problem+json": { schema: ref("RemoteProblem") } },
  });
  const requests = Object.keys(schemas.REMOTE_REQUEST_SCHEMAS).map(
    envelopeComponent,
  );
  const answers = Object.keys(schemas.REMOTE_RESPONSE_SCHEMAS)
    .filter((op) => op !== "handshake")
    .map(envelopeComponent);
  const stream = {
    schema: {
      type: "string",
      description:
        "One text frame per event (`id: <seq>`, `event: <op>`, `data: <frame>`), the stream opening with the comment `: open`. See PROTOCOL.md, Appendix B.",
    },
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "bun-jobs remote executor",
      version: String(WORKER_PROTOCOL_VERSION),
      description:
        "The HTTP surface a remote executor serves to a @bunnery/jobs remote worker: the handshake, the signed operations, the streamed answers and their re-attachment, and the platform probes. Normative text: PROTOCOL.md beside this file. Every message object allows properties it does not list, and a receiver ignores the ones it does not know.",
      license: { name: "MIT" },
    },
    servers: [
      {
        url: "{executor}",
        description:
          "Wherever the executor is mounted; every path below is relative to it.",
        variables: { executor: { default: URL_BASE } },
      },
    ],
    paths: {
      "/": {
        get: {
          operationId: "handshake",
          summary: "The handshake, or a streamed answer asked for again",
          description: `Without \`${REATTACH_QUERY}\`: the handshake. Unsigned, it is the public document (\`authenticated\` null); signed as a bodyless request, the full one, itself signed; a signature that does not verify gives the public document with \`authenticated\` false. With \`${REATTACH_QUERY}\` and \`Last-Event-ID\`: the rest of a streamed invoke's frames, signed over \`"BJ1-REATTACH" LF stream LF last LF id\`.`,
          parameters: [
            protocolHeader,
            idHeader(false),
            signatureHeader(false),
            {
              name: REATTACH_QUERY,
              in: "query",
              required: false,
              description:
                "The streamed invoke's `id`, to ask for its frames again.",
              schema: { type: "string" },
            },
            header(
              "last-event-id",
              "With `stream`: the last frame's `seq` the worker has; the answer starts after it.",
            ),
          ],
          responses: {
            200: {
              description:
                "The handshake document, or the stream's remaining frames.",
              headers: signedAnswer,
              content: {
                "application/json": { schema: ref("HandshakeEnvelope") },
                "text/event-stream": stream,
                "application/x-ndjson": stream,
              },
            },
            401: problem("A re-attach whose signature does not verify."),
            404: problem(
              "`ATTEMPT_UNKNOWN`: this instance no longer holds that stream, or never did.",
            ),
          },
        },
        post: {
          operationId: "operate",
          summary:
            "A signed operation (invoke, cancel, ping, health or status), or an sse session's request",
          description: `Verified as a request before its body is parsed, in this order: the protocol header, the size, the signature, the JSON, the schema, then the \`op\`. An invoke sent with \`accept: ${STREAM_ACCEPT}\` to an executor advertising \`progress-stream\` is answered as a stream. A job's own failure is a \`fail\` outcome inside a 200, never an HTTP error. With \`${SESSION_QUERY}\`, to an executor advertising \`sse-session\` (PROTOCOL.md, Appendix I): \`${SESSION_QUERY}=${SESSION_OPEN}\` opens a session, the body its \`hello\` text frame and the request signed over it, answered with an event stream of the executor's frames; \`${SESSION_QUERY}=<sid>\` carries the worker's frames into that session, one per line, signed over \`"${SESSION_MAGIC}" LF sid LF body\`, answered 204.`,
          parameters: [
            protocolHeader,
            idHeader(false),
            signatureHeader(true),
            {
              name: SESSION_QUERY,
              in: "query",
              required: false,
              description: `\`${SESSION_OPEN}\` to open an sse session, or a session's id to send its frames.`,
              schema: { type: "string" },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { oneOf: requests.map(ref) },
              },
              "text/plain": {
                schema: {
                  type: "string",
                  description: `With \`${SESSION_QUERY}\`: text frames, one per line (PROTOCOL.md, §10.2).`,
                },
              },
            },
          },
          responses: {
            200: {
              description:
                "The answer to the operation, signed, or a streamed invoke's frames.",
              headers: signedAnswer,
              content: {
                "application/json": { schema: { oneOf: answers.map(ref) } },
                "text/event-stream": stream,
                "application/x-ndjson": stream,
              },
            },
            204: {
              description: `With \`${SESSION_QUERY}=<sid>\`: the frames were taken, in order.`,
              headers: {
                [REMOTE_HEADERS.protocol]: {
                  description: "The protocol version.",
                  schema: { type: "string" },
                },
              },
            },
            400: problem(
              "`UNSUPPORTED_PROTOCOL` (with `supported`), `UNSUPPORTED_OP` or `VALIDATION` (with `issues`).",
            ),
            401: problem(
              "`SIGNATURE_MISSING`, `SIGNATURE_INVALID`, `SIGNATURE_TIMESTAMP` or `REPLAYED`. Never signed.",
            ),
            409: problem(
              "`SESSION_ELSEWHERE`, signed: this instance holds no sse session with that id. The worker ends the session and falls back to `http-stream`.",
            ),
            413: problem("`TOO_LARGE`: a body above `maxBodyBytes`."),
            500: problem(
              "`INTERNAL`: the executor itself failed to answer. A worker treats it as a transport error.",
            ),
          },
        },
      },
      "/healthz": {
        get: {
          operationId: "healthz",
          summary: "Whether the process answers",
          description: "Unauthenticated, and discloses nothing.",
          responses: {
            200: {
              description: "It answers.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { ok: { const: true } },
                    required: ["ok"],
                  },
                },
              },
            },
          },
        },
      },
      "/readyz": {
        get: {
          operationId: "readyz",
          summary: "Whether it takes new work now",
          description:
            "Unauthenticated. 503 while every slot is taken, an author's check fails, or it drains.",
          responses: {
            200: {
              description: "Ready.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { ready: { const: true } },
                    required: ["ready"],
                  },
                },
              },
            },
            503: {
              description: "Not ready, and why.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      ready: { const: false },
                      reason: {
                        enum: ["busy", "checks-failed", "draining"],
                      },
                    },
                    required: ["ready", "reason"],
                  },
                },
              },
            },
          },
        },
      },
    },
    components: { schemas: components() },
    "x-bun-jobs-ops": [...REMOTE_OPS],
    "x-bun-jobs-features": [...WORKER_PROTOCOL_FEATURES],
    "x-bun-jobs-problem-codes": [...REMOTE_PROBLEM_CODES],
  };
}

/* --- transcripts --------------------------------------------------------- */

/** Runs `body` with `Date.now()` frozen, restoring it after. */
async function frozen<T>(body: () => Promise<T>): Promise<T> {
  const now = Date.now;
  Date.now = () => FROZEN_MS;
  try {
    return await body();
  } finally {
    Date.now = now;
  }
}

/** One exchange, as an HTTP/1.1 transcript: request line, headers, body. */
async function exchange(
  label: string,
  handler: (request: Request) => Promise<Response>,
  request: Request,
  body?: string,
): Promise<string> {
  const url = new URL(request.url);
  const lines = [
    `${request.method} ${url.pathname}${url.search} HTTP/1.1`,
    `host: ${url.host}`,
    ...[...request.headers].map(([key, value]) => `${key}: ${value}`),
  ];
  if (body !== undefined) {
    lines.push("", body);
  }
  const response = await handler(request);
  const text = await response.text();
  const answer = [
    `HTTP/1.1 ${response.status}`,
    ...[...response.headers].map(([key, value]) => `${key}: ${value}`),
    "",
    text.trimEnd(),
  ];
  return [
    `#### ${label}`,
    "",
    "```http",
    ...lines,
    "```",
    "",
    "```http",
    ...answer,
    "```",
  ].join("\n");
}

/** The transcripts section's body. */
export async function renderTranscripts(): Promise<string> {
  const navigatorObject = globalThis.navigator as { userAgent?: string };
  const userAgent = Object.getOwnPropertyDescriptor(
    navigatorObject,
    "userAgent",
  );
  Object.defineProperty(navigatorObject, "userAgent", {
    value: RUNTIME,
    configurable: true,
  });
  try {
    return await frozen(async () => {
      const executor = createRemoteExecutor({
        secret: SECRET,
        name: "media",
        handlers: {
          resize: async (job) => {
            await job.updateProgress(50);
            await job.log("resized");
            return { width: 640 };
          },
        },
      });
      const signed = async (id: string, body: string, extra = {}) => ({
        "content-type": "application/json",
        [REMOTE_HEADERS.protocol]: "1",
        [REMOTE_HEADERS.id]: id,
        [REMOTE_HEADERS.signature]: await signEnvelope(body, {
          secret: SECRET,
          direction: "request",
        }),
        ...extra,
      });
      const post = async (
        label: string,
        id: string,
        message: Record<string, unknown>,
        extra: Record<string, string> = {},
      ) => {
        const body = JSON.stringify(message);
        return await exchange(
          label,
          executor,
          new Request(URL_BASE, {
            method: "POST",
            body,
            headers: await signed(id, body, extra),
          }),
          body,
        );
      };
      const job = (id: string) => ({
        id,
        name: "resize",
        data: { src: "a.png" },
        attempt: 1,
        maxAttempts: 3,
        timeoutMs: 30_000,
        idempotencyKey: `app:media:${id}:${FROZEN_MS - 60_000}:0:1`,
        fence: `tok-9f2c:${FROZEN_MS - 1000}`,
        delivery: 1,
      });
      const invoke = (id: string, jobId: string, delivery = 1) => ({
        v: 1,
        op: "invoke",
        id,
        kind: "job",
        now: FROZEN_MS,
        deadlineAt: FROZEN_MS + 60_000,
        namespace: "app",
        queue: "media",
        worker: { id: "w-1", key: "media-worker" },
        jobs: [{ ...job(jobId), delivery }],
      });
      const ref = (jobId: string) => ({
        queue: { ns: "app", queue: "media" },
        job: jobId,
        attempt: 1,
      });

      const out: string[] = [];
      out.push(
        await exchange(
          "The handshake, unsigned: the public document",
          executor,
          new Request(URL_BASE, {
            headers: { [REMOTE_HEADERS.protocol]: "1" },
          }),
        ),
      );
      out.push(
        await exchange(
          "The handshake, signed: the full document, signed",
          executor,
          new Request(URL_BASE, {
            headers: {
              [REMOTE_HEADERS.protocol]: "1",
              [REMOTE_HEADERS.id]: "hs-1",
              [REMOTE_HEADERS.signature]: await signEnvelope(null, {
                secret: SECRET,
                direction: "request",
                id: "hs-1",
              }),
            },
          }),
        ),
      );
      out.push(await post("A unary invoke", "inv-1", invoke("inv-1", "42")));
      out.push(
        await post(
          "The same attempt delivered again: answered from the record, not run",
          "inv-2",
          invoke("inv-2", "42", 2),
        ),
      );
      out.push(
        await post(
          "A streamed invoke (Appendix B)",
          "inv-3",
          invoke("inv-3", "43"),
          { accept: STREAM_ACCEPT },
        ),
      );
      out.push(
        await exchange(
          "The stream asked for again after frame 2 (Appendix B)",
          executor,
          new Request(`${URL_BASE}?${REATTACH_QUERY}=inv-3`, {
            headers: {
              accept: STREAM_ACCEPT,
              "last-event-id": "2",
              [REMOTE_HEADERS.protocol]: "1",
              [REMOTE_HEADERS.id]: "ra-1",
              [REMOTE_HEADERS.signature]: await signEnvelope(
                reattachSignedBase("inv-3", "2", "ra-1"),
                { secret: SECRET, direction: "request" },
              ),
            },
          }),
        ),
      );
      out.push(
        await post("Status: one attempt done, one never seen", "st-1", {
          v: 1,
          op: "status",
          id: "st-1",
          jobs: [ref("42"), ref("99")],
        }),
      );
      out.push(
        await post("Cancel: nothing of that attempt runs here", "c-1", {
          v: 1,
          op: "cancel",
          id: "c-1",
          jobs: [ref("99")],
          reason: "timeout",
        }),
      );
      out.push(await post("Ping", "p-1", { v: 1, op: "ping", id: "p-1" }));
      {
        const body = JSON.stringify({ v: 1, op: "ping", id: "p-2" });
        out.push(
          await exchange(
            "Refused: signed with another key",
            executor,
            new Request(URL_BASE, {
              method: "POST",
              body,
              headers: {
                "content-type": "application/json",
                [REMOTE_HEADERS.protocol]: "1",
                [REMOTE_HEADERS.id]: "p-2",
                [REMOTE_HEADERS.signature]: await signEnvelope(body, {
                  secret: "another-secret-also-at-least-32-bytes",
                  direction: "request",
                }),
              },
            }),
            body,
          ),
        );
      }
      {
        const body = JSON.stringify({ v: 1, op: "ping", id: "p-3" });
        out.push(
          await exchange(
            "Refused: a protocol version it does not speak",
            executor,
            new Request(URL_BASE, {
              method: "POST",
              body,
              headers: {
                ...(await signed("p-3", body)),
                [REMOTE_HEADERS.protocol]: "2",
              },
            }),
            body,
          ),
        );
      }
      out.push(
        await exchange(
          "Readiness",
          executor,
          new Request(`${URL_BASE}/readyz`),
        ),
      );
      return out.join("\n\n");
    });
  } finally {
    if (userAgent === undefined) {
      delete (navigatorObject as { userAgent?: string }).userAgent;
    } else {
      Object.defineProperty(navigatorObject, "userAgent", userAgent);
    }
  }
}

/* --- Appendix V ---------------------------------------------------------- */

/** HMAC-SHA256 as hex, apart from the signer. */
const hmacHex = (key: string, payload: string) =>
  createHmac("sha256", key).update(payload, "utf8").digest("hex");

/** One signature vector, checked against an independent HMAC. */
async function signatureVector(
  title: string,
  input: {
    secret: string | readonly string[];
    direction: "request" | "response";
    body: string | null;
    id?: string;
  },
): Promise<string> {
  const t = Math.floor(FROZEN_MS / 1000);
  const header = await signEnvelope(input.body, {
    secret: input.secret,
    direction: input.direction,
    now: FROZEN_MS,
    ...(input.id === undefined ? {} : { id: input.id }),
  });
  const d = input.direction === "request" ? "q" : "r";
  const payload =
    input.body === null ? `${t}.q.${input.id}` : `${t}.${d}.${input.body}`;
  const key =
    typeof input.secret === "string" ? input.secret : input.secret[0]!;
  const expected = `t=${t},v1=${hmacHex(key, payload)}`;
  if (header !== expected) {
    throw new Error(
      `Vector "${title}": the signer gave ${header}, an independent HMAC ${expected}`,
    );
  }
  const secretLine =
    typeof input.secret === "string"
      ? `secret:    ${input.secret}`
      : `secrets:   ${input.secret.join(" , ")}   (the first signs)`;
  return [
    `**${title}**`,
    "",
    "```text",
    secretLine,
    `direction: ${input.direction} (${d})`,
    `t:         ${t}`,
    input.body === null
      ? `id:        ${input.id}`
      : `body:      ${JSON.stringify(input.body)}`,
    `payload:   ${JSON.stringify(payload)}`,
    `header:    ${header}`,
    "```",
  ].join("\n");
}

/** A text-frame vector from the fixture, as committed. */
interface FrameAccept {
  name: string;
  sid: string;
  dir: string;
  seq: number;
  ack: number;
  json: string;
  macInput: string;
  macHex: string;
  mac: string;
  frame: string;
}

/** A frame a receiver must refuse, as committed. */
interface FrameReject {
  name: string;
  sid: string;
  dir: string;
  frame: string;
  reason: string;
}

/** Appendix V's body. */
export async function renderVectors(): Promise<string> {
  const out: string[] = [];
  out.push(
    "### V.1 The HTTP signature",
    "",
    `Every MAC is HMAC-SHA256 keyed with the UTF-8 bytes of the secret; \`t\` is ${Math.floor(FROZEN_MS / 1000)}. \`payload\` and \`body\` are JSON string literals here, so their quotes and escapes are not part of the bytes.`,
    "",
  );
  const ping = JSON.stringify({ v: 1, op: "ping", id: "p-1" });
  const pong = JSON.stringify({ v: 1, op: "pong", id: "p-1" });
  out.push(
    await signatureVector("A request with a body", {
      secret: SECRET,
      direction: "request",
      body: ping,
    }),
    "",
    await signatureVector("A response with a body", {
      secret: SECRET,
      direction: "response",
      body: pong,
    }),
    "",
    await signatureVector("A bodyless request (the signed handshake)", {
      secret: SECRET,
      direction: "request",
      body: null,
      id: "hs-1",
    }),
    "",
    await signatureVector(
      "A re-attach: the base, signed as a body (Appendix B)",
      {
        secret: SECRET,
        direction: "request",
        body: reattachSignedBase("inv-3", "2", "ra-1"),
      },
    ),
    "",
    await signatureVector("A rotation list: the first key signs", {
      secret: ["new-secret-at-least-thirty-two-bytes", SECRET],
      direction: "request",
      body: ping,
    }),
    "",
    "### V.2 The handshake's `secretHash`",
    "",
    "The lower-case hex SHA-256 of the UTF-8 bytes of the first key:",
    "",
    "```text",
    `secret:     ${SECRET}`,
    `secretHash: ${createHash("sha256").update(SECRET, "utf8").digest("hex")}`,
    "```",
    "",
  );

  const frames = JSON.parse(readFileSync(FRAME_VECTORS, "utf8")) as {
    secret: string;
    frameFormat: string;
    macInputFormat: string;
    accept: FrameAccept[];
    reject: FrameReject[];
  };
  out.push(
    "### V.3 The text frame",
    "",
    `Secret \`${frames.secret}\`. \`frame = ${frames.frameFormat}\`, \`mac = base64url-unpadded(HMAC-SHA256(key, ${frames.macInputFormat}))\`. Strings are JSON string literals; \`\\n\` in \`macInput\` is one line feed.`,
    "",
    "Frames a receiver accepts:",
    "",
  );
  for (const vector of frames.accept) {
    const check = createHmac("sha256", frames.secret)
      .update(vector.macInput, "utf8")
      .digest("base64url");
    if (check !== vector.mac) {
      throw new Error(`Frame vector "${vector.name}" does not verify`);
    }
    out.push(
      `**${vector.name}**`,
      "",
      "```text",
      `sid:      ${JSON.stringify(vector.sid)}`,
      `dir:      ${vector.dir}`,
      `seq, ack: ${vector.seq}, ${vector.ack}`,
      `json:     ${JSON.stringify(vector.json)}`,
      `macInput: ${JSON.stringify(vector.macInput)}`,
      `mac:      ${vector.mac}   (hex ${vector.macHex})`,
      `frame:    ${JSON.stringify(vector.frame)}`,
      "```",
      "",
    );
  }
  out.push(
    "Frames a receiver refuses, checked with the `sid` and `dir` given:",
    "",
  );
  for (const vector of frames.reject) {
    out.push(
      `**${vector.name}**`,
      "",
      "```text",
      `sid:    ${JSON.stringify(vector.sid)}`,
      `dir:    ${vector.dir}`,
      `frame:  ${JSON.stringify(vector.frame)}`,
      `reason: ${vector.reason}`,
      "```",
      "",
    );
  }
  out.push(...binaryVectors());
  return out.join("\n").trimEnd();
}

/** Hex, 32 bytes to a line, for a code block. */
function hexLines(hex: string, indent: string): string {
  const lines: string[] = [];
  for (let at = 0; at < hex.length; at += 64) {
    lines.push(hex.slice(at, at + 64).replace(/(..)(?!$)/g, "$1 "));
  }
  return lines.join(`\n${indent}`);
}

/** V.4 and V.5: the binary frame, MAC'd and sealed, checked with node:crypto here. */
function binaryVectors(): string[] {
  const vectors = JSON.parse(
    readFileSync(BINARY_VECTORS, "utf8"),
  ) as BinaryVectors;
  const salt = Buffer.from(vectors.hkdf.saltHex, "hex");
  for (const dir of ["g", "e"] as const) {
    const key = Buffer.from(
      hkdfSync("sha256", vectors.secret, salt, vectors.hkdf.info[dir], 32),
    ).toString("hex");
    if (key !== vectors.hkdf.keys[dir]) {
      throw new Error(`The HKDF vector for ${dir} does not verify`);
    }
  }
  const out: string[] = [
    "### V.4 The binary frame",
    "",
    `Secret \`${vectors.secret}\`; the session's nonces are the text frame's, so \`sid\` is \`${vectors.session.sid}\`. Bytes are hex. \`authenticated\` is what the tag covers: for a MAC'd frame, \`"BJ1b" LF sid LF dir LF\` then the header and the payload; for a sealed one, the AAD, which is the same prefix and the header alone. A frame on the TCP binding is sent behind its 4-byte length ([Appendix D](#appendix-d-the-tcp-binding)), which is not shown.`,
    "",
    "Frames a receiver accepts:",
    "",
  ];
  const accepted = (sealed: boolean) =>
    vectors.accept.filter((vector) => vector.sealed === sealed);
  const block = (vector: BinaryVectors["accept"][number]) => {
    const frame = Buffer.from(vector.frameHex, "hex");
    if (vector.sealed) {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(vectors.hkdf.keys[vector.dir], "hex"),
        Buffer.from(vector.nonceHex!, "hex"),
      );
      decipher.setAAD(Buffer.from(vector.authenticatedHex, "hex"));
      decipher.setAuthTag(frame.subarray(frame.length - 16));
      const plain = Buffer.concat([
        decipher.update(frame.subarray(48, frame.length - 16)),
        decipher.final(),
      ]).toString("utf8");
      if (plain !== vector.json) {
        throw new Error(`Binary vector "${vector.name}" does not open`);
      }
    } else {
      const tag = createHmac("sha256", vectors.secret)
        .update(Buffer.from(vector.authenticatedHex, "hex"))
        .digest("hex");
      if (tag !== vector.tagHex) {
        throw new Error(`Binary vector "${vector.name}" does not verify`);
      }
    }
    return [
      `**${vector.name}**`,
      "",
      "```text",
      `sid, dir:       ${JSON.stringify(vector.sid)}, ${vector.dir}`,
      `pn, seq, ack:   ${vector.pn}, ${vector.seq}, ${vector.ack}`,
      `json:           ${JSON.stringify(vector.json)}`,
      `header:         ${hexLines(vector.headerHex, "                ")}`,
      `authenticated:  ${hexLines(vector.authenticatedHex, "                ")}`,
      ...(vector.nonceHex === undefined
        ? []
        : [`nonce:          ${hexLines(vector.nonceHex, "                ")}`]),
      `tag:            ${hexLines(vector.tagHex, "                ")}`,
      `frame:          ${hexLines(vector.frameHex, "                ")}`,
      "```",
      "",
    ];
  };
  for (const vector of accepted(false)) {
    out.push(...block(vector));
  }
  out.push(
    "### V.5 Sealing",
    "",
    "The direction keys, from HKDF-SHA256 with the secret's UTF-8 bytes as the input key, the two nonces' decoded bytes (the dialler's, then the dialled side's) as the salt, and 32 bytes of output:",
    "",
    "```text",
    `salt:   ${hexLines(vectors.hkdf.saltHex, "        ")}`,
    `info g: ${JSON.stringify(vectors.hkdf.info.g)}`,
    `key g:  ${hexLines(vectors.hkdf.keys.g, "        ")}`,
    `info e: ${JSON.stringify(vectors.hkdf.info.e)}`,
    `key e:  ${hexLines(vectors.hkdf.keys.e, "        ")}`,
    "```",
    "",
    "Sealed frames a receiver accepts (AES-256-GCM under the sender's direction key; the 16-byte tag ends the frame):",
    "",
  );
  for (const vector of accepted(true)) {
    out.push(...block(vector));
  }
  out.push(
    "Frames a receiver refuses, checked with the `sid` and `dir` given, on a session sealed or not as `sealed` says:",
    "",
  );
  for (const vector of vectors.reject) {
    out.push(
      `**${vector.name}**`,
      "",
      "```text",
      `sid, dir: ${JSON.stringify(vector.sid)}, ${vector.dir}`,
      `sealed:   ${vector.sealed}`,
      `frame:    ${hexLines(vector.frameHex, "          ")}`,
      `reason:   ${vector.reason}`,
      "```",
      "",
    );
  }
  return out;
}

/* --- the files ----------------------------------------------------------- */

/** Replaces what sits between a generated block's markers. */
export function splice(document: string, name: string, body: string): string {
  const begin = `<!-- BEGIN generated: ${name} -->`;
  const end = `<!-- END generated: ${name} -->`;
  const from = document.indexOf(begin);
  const to = document.indexOf(end);
  if (from === -1 || to === -1 || to < from) {
    throw new Error(`PROTOCOL.md has no "${name}" block (${begin} … ${end})`);
  }
  return `${document.slice(0, from + begin.length)}\n\n${body}\n\n${document.slice(to)}`;
}

/** Each file this writes, with what it holds and what it should hold. */
export async function render(
  dir: string,
): Promise<{ path: string; current: string; expected: string }[]> {
  const openapiPath = `${dir}/openapi.json`;
  const protocolPath = `${dir}/PROTOCOL.md`;
  const read = (path: string) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "";
    }
  };
  const protocol = read(protocolPath);
  const expectedProtocol = splice(
    splice(protocol, "transcripts", await renderTranscripts()),
    "vectors",
    await renderVectors(),
  );
  return [
    {
      path: openapiPath,
      current: read(openapiPath),
      expected: `${JSON.stringify(renderOpenApi(), null, 2)}\n`,
    },
    { path: protocolPath, current: protocol, expected: expectedProtocol },
  ];
}

if (import.meta.main) {
  const at = process.argv.indexOf("--dir");
  const dir = (at === -1 ? DEFAULT_DIR : process.argv[at + 1]!).replace(
    /\/$/,
    "",
  );
  const files = await render(dir);
  if (process.argv.includes("--check")) {
    const stale = files.filter((file) => file.current !== file.expected);
    for (const file of stale) {
      console.error(
        `${file.path} is stale: run bun scripts/generate-remote-spec.ts`,
      );
    }
    process.exit(stale.length === 0 ? 0 : 1);
  }
  for (const file of files) {
    if (file.current !== file.expected) {
      writeFileSync(file.path, file.expected);
      console.log(`wrote ${file.path}`);
    }
  }
}
