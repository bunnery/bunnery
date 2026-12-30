import type { RemoteSecret } from "../signing";
import { readSse } from "../protocol/sse";
import { decodeTextFrame } from "../protocol/frame";
import { keysOf, signEnvelope, verifyEnvelope } from "../signing";
import { REMOTE_HEADERS, WORKER_PROTOCOL_VERSION } from "../constants";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { FrameMessage } from "../protocol/frame";
import type { InvokeEnvelope, RemoteInvokeJob } from "../types";
import { parseJson } from "@bunnery/contract";

/**
 * The conformance kit's side of the protocol: the requests a worker would
 * send, built by hand so each check can bend exactly one rule, and the
 * answers read and verified. Internal to `./remote/testing`.
 */

/** How the kit reaches the candidate: `fetch`, or a fetch handler called directly. */
export type ConformanceFetch = (request: Request) => Promise<Response>;

/** One answer, read whole. */
export interface ReadAnswer {
  /** The HTTP status. */
  readonly status: number;
  /** The response headers. */
  readonly headers: Headers;
  /** The body as text. */
  readonly text: string;
  /** The body parsed as JSON, or `undefined` when it is not JSON. */
  readonly body: JsonValue | undefined;
  /** Whether a `bun-jobs-signature` was sent. */
  readonly hasSignature: boolean;
  /** Whether it verifies as a response under the kit's secret. */
  readonly signed: boolean;
}

/** One verified frame of a streamed answer. */
export interface StreamFrame {
  /** Its sequence number. */
  readonly seq: number;
  /** The SSE event id, when the stream is SSE. */
  readonly eventId?: string;
  /** The SSE event name, when the stream is SSE. */
  readonly event?: string;
  /** The message. */
  readonly message: FrameMessage;
}

/** A streamed answer, read whole and every frame decoded. */
export interface ReadStream {
  /** The HTTP status. */
  readonly status: number;
  /** The response headers. */
  readonly headers: Headers;
  /** The raw body, as received. */
  readonly text: string;
  /** The frames that verified, in order. */
  readonly frames: readonly StreamFrame[];
  /** Frames that did not verify, with why. */
  readonly refused: readonly string[];
}

/** What a check needs to talk to the candidate. */
export interface ProtocolClient {
  /** The candidate's URL. */
  readonly url: string;
  /** The secret the candidate is configured with. */
  readonly secret: RemoteSecret;
  /** Sends one request, bounded by the check's time. */
  readonly send: (request: Request) => Promise<Response>;
  /** A fresh id with `prefix`, unique in this run. */
  readonly id: (prefix: string) => string;
}

/** Makes a client over `fetch`, each request bounded by `timeoutMs`. */
export function protocolClient(options: {
  /** The candidate's URL. */
  url: string;
  /** Its secret. */
  secret: RemoteSecret;
  /** How requests reach it. */
  fetch: ConformanceFetch;
  /** The longest one request may take, in ms. */
  timeoutMs: number;
}): ProtocolClient {
  const run = Math.random().toString(36).slice(2, 10);
  let counter = 0;
  return {
    url: options.url,
    secret: options.secret,
    id: (prefix) => {
      counter += 1;
      return `${prefix}_conf_${run}_${counter}`;
    },
    send: async (request) => {
      // The request is aborted at the timeout too, so a real connection to a
      // silent executor does not stay open behind the report.
      const controller = new AbortController();
      const bounded = new Request(request, { signal: controller.signal });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `no answer to ${request.method} ${new URL(request.url).pathname} within ${options.timeoutMs} ms`,
            ),
          );
          controller.abort();
        }, options.timeoutMs);
      });
      try {
        return await Promise.race([options.fetch(bounded), timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Options for {@link post}. */
export interface PostOptions {
  /** The `bun-jobs-id` header, for a body given as text. */
  id?: string;
  /** Sign with this secret instead of the client's. */
  secret?: RemoteSecret;
  /** The signing clock. */
  now?: number;
  /** Sign as a response instead. */
  direction?: "request" | "response";
  /** Leave the signature off. */
  unsigned?: boolean;
  /** Use this signature header instead. */
  signature?: string;
  /** Sign these bytes instead of the body sent. */
  signedBody?: string;
  /** Extra or replacing headers. */
  headers?: Record<string, string>;
}

/** A signed `POST` of `body` (an envelope or raw text) to the candidate. */
export async function post<TBody>(
  client: ProtocolClient,
  body: TBody,
  options: PostOptions = {},
): Promise<Request> {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    [REMOTE_HEADERS.protocol]: String(WORKER_PROTOCOL_VERSION),
  };
  const id =
    options.id ??
    (typeof body === "object" && body !== null && "id" in body
      ? body.id
      : undefined);
  if (typeof id === "string") {
    headers[REMOTE_HEADERS.id] = id;
  }
  if (options.signature !== undefined) {
    headers[REMOTE_HEADERS.signature] = options.signature;
  } else if (options.unsigned !== true) {
    headers[REMOTE_HEADERS.signature] = await signEnvelope(
      options.signedBody ?? text,
      {
        direction: options.direction ?? "request",
        secret: options.secret ?? client.secret,
        now: options.now,
      },
    );
  }
  Object.assign(headers, options.headers);
  return new Request(client.url, { method: "POST", body: text, headers });
}

/** A `GET` of the candidate's URL (or `path` under it), signed unless `unsigned`. */
export async function get(
  client: ProtocolClient,
  options: {
    /** Leave the signature off. */
    unsigned?: boolean;
    /** Sign with this secret instead. */
    secret?: RemoteSecret;
    /** A path under the URL, e.g. `"/healthz"`. */
    path?: string;
  } = {},
): Promise<Request> {
  const id = client.id("hs");
  const headers: Record<string, string> = {};
  if (options.unsigned !== true) {
    headers[REMOTE_HEADERS.id] = id;
    headers[REMOTE_HEADERS.signature] = await signEnvelope(null, {
      direction: "request",
      secret: options.secret ?? client.secret,
      id,
    });
  }
  const url =
    options.path === undefined
      ? client.url
      : `${client.url.replace(/\/+$/, "")}${options.path}`;
  return new Request(url, { headers });
}

/** Reads an answer whole and verifies its signature as a response. */
export async function read(
  client: ProtocolClient,
  response: Response,
): Promise<ReadAnswer> {
  const text = await response.text();
  const header = response.headers.get(REMOTE_HEADERS.signature);
  const signed =
    header === null
      ? false
      : (
          await verifyEnvelope(text, header, {
            direction: "response",
            secret: client.secret,
          })
        ).ok;
  let body: JsonValue | undefined;
  try {
    body = text.length === 0 ? undefined : parseJson(text);
  } catch {
    body = undefined;
  }
  return {
    status: response.status,
    headers: response.headers,
    text,
    body,
    hasSignature: header !== null,
    signed,
  };
}

/**
 * Reads a streamed answer whole (SSE or NDJSON, by its content type) and
 * decodes every frame under `sid`, the invoke's id, as the executor's.
 */
export async function readStream(
  client: ProtocolClient,
  response: Response,
  sid: string,
): Promise<ReadStream> {
  const text = await response.text();
  const keys = keysOf(client.secret);
  const frames: StreamFrame[] = [];
  const refused: string[] = [];
  const type = response.headers.get("content-type") ?? "";
  const lines: { data: string; id?: string; event?: string }[] = [];
  if (type.startsWith("text/event-stream")) {
    for await (const item of readSse(new Blob([text]).stream())) {
      if (item.kind === "event") {
        lines.push({ data: item.data, id: item.id, event: item.event });
      }
    }
  } else {
    for (const line of text.split("\n")) {
      if (line.trim().length > 0) {
        lines.push({ data: line.trim() });
      }
    }
  }
  for (const line of lines) {
    const decoded = await decodeTextFrame(line.data, { keys, sid, dir: "e" });
    if (decoded.ok) {
      frames.push({
        seq: decoded.frame.seq,
        eventId: line.id,
        event: line.event,
        message: decoded.frame.message,
      });
    } else {
      refused.push(`${decoded.reason}: ${decoded.detail}`);
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    text,
    frames,
    refused,
  };
}

/** The envelope of an invoke of `jobs`, deadline `budgetMs` out on the kit's clock. */
export function invokeEnvelope(
  client: ProtocolClient,
  jobs: readonly RemoteInvokeJob[],
  options: {
    /** The worker's clock to send. Default now. */
    now?: number;
    /** How long the worker waits, in ms. Default 30 s. */
    budgetMs?: number;
    /** Extra members, beside the envelope's own (never in place of one). */
    extra?: JsonObject;
  } = {},
): InvokeEnvelope {
  const now = options.now ?? Date.now();
  return {
    ...options.extra,
    v: WORKER_PROTOCOL_VERSION,
    op: "invoke",
    id: client.id("inv"),
    now,
    deadlineAt: now + (options.budgetMs ?? 30_000),
    namespace: "conformance",
    queue: "conformance",
    worker: { id: "conformance-kit", key: "conformance.conformance" },
    jobs: [...jobs],
  };
}

/** One job of an invoke, with every required member filled in. */
export function invokeJob(
  client: ProtocolClient,
  name: string,
  data: JsonValue,
  overrides: Partial<RemoteInvokeJob> = {},
): RemoteInvokeJob {
  const id = overrides.id ?? client.id("job");
  const attempt = overrides.attempt ?? 1;
  return {
    id,
    name,
    data,
    attempt,
    idempotencyKey: `conformance:conformance:${id}:${attempt}`,
    fence: `conf-${id}:1000`,
    delivery: 1,
    ...overrides,
  };
}
