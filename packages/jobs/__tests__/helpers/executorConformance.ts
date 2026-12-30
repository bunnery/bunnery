/**
 * The black-box conformance checks for a remote executor over `http` and
 * `http-stream`, run against any executor process the kit can start
 * (`spawnExternalExecutor`): the TypeScript reference first, then each
 * reference in `executors/<lang>/`.
 *
 * Every check is `{ id, group, feature?, run(ctx) }`, stable by id, and
 * talks to the executor only over the wire, through `ctx.url`, plus what the
 * process reports (`ctx.executor.ran`) and the signals the kit sends it. A
 * check whose feature the handshake does not list is skipped, and says so.
 *
 * The executor's side of the contract (beyond the protocol): its handlers
 * `echo`, `progress`, `fail`, `fatal` and `slow`, its `EXECUTOR_*`
 * configuration, its stdout lines (see `spawnExecutor.ts`), drain on
 * SIGTERM, and `--self-test`.
 */

import type { InvokeEnvelope, RemoteInvokeJob } from "../../lib/remote";
import type { HttpProxy } from "./faultProxies";
import type { ExternalExecutorSpec, SpawnedExecutor } from "./spawnExecutor";
import { mkdirSync, readFileSync } from "node:fs";
import process from "node:process";
import { expect } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { signEnvelope, verifyEnvelope } from "../../lib/remote";
import { decodeTextFrame } from "../../lib/remote/protocol/frame";
import {
  reattachSignedBase,
  STREAM_ACCEPT,
} from "../../lib/remote/protocol/http-stream";
import { readSse } from "../../lib/remote/protocol/sse";
import { testNamespace, waitFor } from "../helpers";
import { interceptingHttpProxy } from "./faultProxies";
import {
  invoke,
  job,
  nextId,
  read,
  SECRET,
  signedGet,
  signedPost,
  until,
  WRONG_SECRET,
} from "./remoteExecutor";
import { containerCommand, spawnExternalExecutor } from "./spawnExecutor";
import type { JsonValue } from "@bunnery/common/contract";

// ── What a check sees ───────────────────────────────────────────────────

/** Everything a check may use. */
export interface CheckContext {
  /** The executor's label: `"bun"`, `"rust"`. */
  readonly label: string;
  /** Where requests go: the executor's URL, or a proxy's in front of it. */
  readonly url: string;
  /** The secret it was started with (the first, when several). */
  readonly secret: string;
  /** Its full handshake document, read once before the checks. */
  readonly handshake: Record<string, any>;
  /** The features its handshake lists. */
  readonly features: ReadonlySet<string>;
  /** The process, for what it reports and the signals the kit sends. */
  readonly executor: SpawnedExecutor;
  /**
   * Starts another instance of the same executor with these `EXECUTOR_*`
   * values added, stopped after the check: for a check that needs its own
   * configuration, or ends the process.
   */
  spawn: (env?: Record<string, string>) => Promise<SpawnedExecutor>;
}

/** One conformance check. */
export interface ConformanceCheck {
  /** A stable id, `group.name`. */
  readonly id: string;
  /** Its group: `handshake`, `signing`, `invoke`, … */
  readonly group: string;
  /** The handshake feature it needs; without it the check is skipped. */
  readonly feature?: string;
  /** Its time limit, in ms. Default 15 s. */
  readonly timeoutMs?: number;
  /** Runs it; throws (an `expect` failing) when the executor does not conform. */
  run: (ctx: CheckContext) => Promise<void>;
}

// ── Requests ────────────────────────────────────────────────────────────

/** The URL `url` names, with `/<segment>` appended to its path. */
function under(url: string, segment: string): string {
  const target = new URL(url);
  target.pathname = `${target.pathname.replace(/\/+$/, "")}/${segment}`;
  return target.href;
}

/** The URL's origin with `/<segment>`: a probe at the server's root. */
function atRoot(url: string, segment: string): string {
  return `${new URL(url).origin}/${segment}`;
}

/** A signed `POST` of `body` to the executor, answered. */
async function post(
  ctx: CheckContext,
  body: unknown,
  options: Parameters<typeof signedPost>[2] = {},
): Promise<Response> {
  return await fetch(
    await signedPost(ctx.url, body, { secret: ctx.secret, ...options }),
  );
}

/** A `ping` envelope with a fresh id. */
function ping(): { v: 1; op: "ping"; id: string } {
  return { v: 1, op: "ping", id: nextId("p") };
}

/** An invoke's outcomes, answered unary and verified as a response. */
async function outcomesOf(
  ctx: CheckContext,
  envelope: InvokeEnvelope,
): Promise<any[]> {
  const answer = await read(await post(ctx, envelope), ctx.secret);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  expect(answer.signed, "the invoke's answer verifies as a response").toBe(
    true,
  );
  expect(answer.body.op).toBe("invoke-result");
  expect(answer.body.id).toBe(envelope.id);
  return answer.body.outcomes as any[];
}

/** One job's outcome, invoked alone. */
async function outcome(
  ctx: CheckContext,
  sent: RemoteInvokeJob,
  overrides: Partial<InvokeEnvelope> = {},
): Promise<any> {
  const [first] = await outcomesOf(ctx, invoke([sent], overrides));
  return first;
}

/** Expects a refusal: the status, the problem's code, and whether it is signed. */
async function expectProblem(
  ctx: CheckContext,
  response: Response,
  status: number,
  code: string,
  signed: boolean,
): Promise<any> {
  const answer = await read(response, ctx.secret);
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  expect(response.headers.get("content-type") ?? "").toContain(
    "application/problem+json",
  );
  expect(answer.body.code).toBe(code);
  expect(answer.body.type).toBe(`urn:bun-jobs:error:${code}`);
  expect(answer.body.status).toBe(status);
  if (signed) {
    expect(answer.signed, `the ${code} answer is signed`).toBe(true);
  } else {
    expect(answer.hasSignature, `the ${code} answer carries no signature`).toBe(
      false,
    );
  }
  return answer.body;
}

/** How many times the executor reported starting `jobId`. */
function runsOf(ctx: CheckContext, jobId: string): number {
  return ctx.executor.ran.filter((entry) => entry.job === jobId).length;
}

/**
 * A line of a stack trace in any reference's language: the JVM's and .NET's
 * `at …` frames, Python's and Ruby's tracebacks, PHP's `Stack trace:`, Go's
 * `goroutine N [`, Rust's backtrace and panic, and JavaScript's frames.
 */
const STACK_TRACE =
  /Traceback \(most recent call last\)|Stack trace:|stack backtrace:|panicked at|goroutine \d+ \[|^\s+at \S.*[):]\d*\)?$|^\s+from \S+:\d+:in /m;

/** Waits until the executor has reported starting `jobId`. */
async function started(executor: SpawnedExecutor, jobId: string) {
  await until(() => executor.ran.some((entry) => entry.job === jobId), 10_000);
}

// ── Streams ─────────────────────────────────────────────────────────────

/** One verified frame of a streamed answer. */
interface StreamFrame {
  seq: number;
  ack: number;
  /** The SSE event name, for SSE. */
  event?: string;
  /** The SSE id, for SSE. */
  id?: string;
  /** The frame line exactly as received. */
  line: string;
  message: Record<string, any>;
  /** When it arrived, ms since the epoch. */
  at: number;
}

/** What a streamed answer held. */
interface StreamRead {
  response: Response;
  /** The SSE comments, in order (`open` first). */
  comments: string[];
  /** When the first byte of the body arrived. */
  firstAt: number;
  frames: StreamFrame[];
}

/**
 * Reads a streamed answer to its end, verifying each frame under `sid`
 * (the invoke's id) as the executor's (`dir` `e`): a frame that does not
 * verify fails the check.
 */
async function readStream(
  ctx: CheckContext,
  response: Response,
  sid: string,
): Promise<StreamRead> {
  const keys = [new TextEncoder().encode(ctx.secret)];
  const type = response.headers.get("content-type") ?? "";
  const lines: {
    line: string;
    event?: string;
    id?: string;
    at: number;
  }[] = [];
  const comments: string[] = [];
  let firstAt = 0;
  if (type.startsWith("text/event-stream")) {
    for await (const item of readSse(response.body!)) {
      firstAt ||= Date.now();
      if (item.kind === "comment") {
        comments.push(item.text.trim());
      } else {
        lines.push({
          line: item.data,
          event: item.event,
          id: item.id,
          at: Date.now(),
        });
      }
    }
  } else {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        break;
      }
      firstAt ||= Date.now();
      text += decoder.decode(next.value, { stream: true });
      let end = text.indexOf("\n");
      while (end >= 0) {
        const line = text.slice(0, end).replace(/\r$/, "");
        text = text.slice(end + 1);
        end = text.indexOf("\n");
        if (line.length > 0) {
          lines.push({ line, at: Date.now() });
        }
      }
    }
  }
  const frames: StreamFrame[] = [];
  for (const entry of lines) {
    const decoded = await decodeTextFrame(entry.line, {
      keys,
      sid,
      dir: "e",
    });
    expect(
      decoded.ok,
      `frame ${JSON.stringify(entry.line)} verifies: ${decoded.ok ? "" : decoded.detail}`,
    ).toBe(true);
    if (!decoded.ok) {
      continue;
    }
    frames.push({
      seq: decoded.frame.seq,
      ack: decoded.frame.ack,
      event: entry.event,
      id: entry.id,
      line: entry.line,
      message: decoded.frame.message as Record<string, any>,
      at: entry.at,
    });
  }
  return { response, comments, firstAt, frames };
}

/** A signed invoke asking for a stream, answered. */
async function streamInvoke(
  ctx: CheckContext,
  envelope: InvokeEnvelope,
  accept = STREAM_ACCEPT,
): Promise<Response> {
  return await post(ctx, envelope, { headers: { accept } });
}

/** Checks a complete stream's frames: seq from 1, ack 0, ending `close COMPLETE`. */
function expectWellFormed(read: StreamRead): void {
  read.frames.forEach((frame, index) => {
    expect(frame.seq, "seq counts from 1, without a gap").toBe(index + 1);
    expect(frame.ack, "a stream's frames carry ack 0").toBe(0);
    if (frame.event !== undefined) {
      expect(frame.event, "the SSE event is the frame's op").toBe(
        frame.message.op,
      );
      expect(frame.id, "the SSE id is the frame's seq").toBe(String(frame.seq));
    }
  });
  const last = read.frames.at(-1);
  expect(last?.message.op, "the stream ends with close").toBe("close");
  expect(last?.message.code).toBe("COMPLETE");
}

/** A signed re-attach `GET` for `stream` after `last`. */
async function reattach(
  ctx: CheckContext,
  stream: string,
  last: string,
  sign: { stream?: string; last?: string } = {},
): Promise<Response> {
  const id = nextId("ra");
  const signature = await signEnvelope(
    reattachSignedBase(sign.stream ?? stream, sign.last ?? last, id),
    { direction: "request", secret: ctx.secret },
  );
  const url = new URL(ctx.url);
  url.searchParams.set("stream", stream);
  return await fetch(url, {
    headers: {
      accept: STREAM_ACCEPT,
      "bun-jobs-id": id,
      "bun-jobs-protocol": "1",
      "bun-jobs-signature": signature,
      "last-event-id": last,
    },
  });
}

// ── The vectors (Appendix V) and the self-test ──────────────────────────

/** `PROTOCOL.md`, beside the package's docs. */
const PROTOCOL = new URL("../../docs/remote/PROTOCOL.md", import.meta.url)
  .pathname;
/** The text-frame vectors Appendix V.3 is generated from. */
const FRAME_VECTORS = new URL(
  "../remote/fixtures/text-frame-vectors.json",
  import.meta.url,
).pathname;

/** One signature vector of Appendix V.1. */
export interface SignatureVector {
  title: string;
  secrets: string[];
  direction: "request" | "response";
  t: number;
  body: string | null;
  id?: string;
  header: string;
}

/** The section of `PROTOCOL.md` between two headings. */
function section(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  if (start < 0 || end < 0) {
    throw new Error(`PROTOCOL.md has no section "${from}"`);
  }
  return text.slice(start, end);
}

/** The `key: value` lines of each ```text block of a section, with each block's bold title. */
function blocks(
  text: string,
): { title: string; fields: Map<string, string> }[] {
  const out: { title: string; fields: Map<string, string> }[] = [];
  const pattern = /\*\*([^*\n]+)\*\*\n\n```text\n([^`]*)```/g;
  for (const match of text.matchAll(pattern)) {
    const fields = new Map<string, string>();
    for (const line of match[2].split("\n")) {
      const colon = line.indexOf(":");
      if (colon > 0) {
        fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
      }
    }
    out.push({ title: match[1], fields });
  }
  return out;
}

/** Appendix V.1's signature vectors and V.2's `secretHash`, read from `PROTOCOL.md`. */
export function publishedVectors(): {
  signatures: SignatureVector[];
  secretHash: { secret: string; secretHash: string };
} {
  const text = readFileSync(PROTOCOL, "utf8");
  const signatures = blocks(
    section(text, "### V.1 The HTTP signature", "### V.2"),
  ).map(({ title, fields }): SignatureVector => {
    const secrets = fields.has("secrets")
      ? fields
          .get("secrets")!
          .replace(/\(the first signs\)$/, "")
          .split(" , ")
          .map((secret) => secret.trim())
      : [fields.get("secret")!];
    const body = fields.has("body")
      ? (JSON.parse(fields.get("body")!) as string)
      : null;
    return {
      title,
      secrets,
      direction: fields.get("direction")!.startsWith("request")
        ? "request"
        : "response",
      t: Number(fields.get("t")),
      body,
      ...(fields.has("id") ? { id: fields.get("id")! } : {}),
      header: fields.get("header")!,
    };
  });
  const hash = section(text, "### V.2", "### V.3");
  const secret = /secret:\s+(\S+)/.exec(hash)![1];
  const secretHash = /secretHash:\s+([\da-f]{64})/.exec(hash)![1];
  if (signatures.length < 5) {
    throw new Error("Appendix V.1 has fewer vectors than expected");
  }
  return { signatures, secretHash: { secret, secretHash } };
}

/** The accepted text-frame vectors (Appendix V.3). */
export function frameVectors(): {
  secret: string;
  sid: string;
  dir: "g" | "e";
  seq: number;
  ack: number;
  json: string;
  frame: string;
}[] {
  const file = JSON.parse(readFileSync(FRAME_VECTORS, "utf8")) as {
    secret: string;
    accept: {
      sid: string;
      dir: "g" | "e";
      seq: number;
      ack: number;
      json: string;
      frame: string;
    }[];
  };
  return file.accept.map((vector) => ({ ...vector, secret: file.secret }));
}

/** The self-test's input (only inputs: no expected value is sent) and what it must answer. */
export function selfTestCase(): {
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
} {
  const { signatures, secretHash } = publishedVectors();
  const frames = frameVectors();
  const flip = (header: string) =>
    header.slice(0, -1) + (header.endsWith("0") ? "1" : "0");
  const verify: Record<string, unknown>[] = [];
  const codes: string[] = [];
  for (const vector of signatures) {
    const base = {
      secrets: vector.secrets,
      direction: vector.direction,
      body: vector.body,
      ...(vector.id === undefined ? {} : { id: vector.id }),
    };
    const nowMs = vector.t * 1000;
    verify.push({ ...base, nowMs, header: vector.header });
    codes.push("OK");
    verify.push({ ...base, nowMs, header: flip(vector.header) });
    codes.push("SIGNATURE_INVALID");
    verify.push({ ...base, nowMs: nowMs + 301_000, header: vector.header });
    codes.push("SIGNATURE_TIMESTAMP");
    verify.push({ ...base, nowMs: nowMs - 301_000, header: vector.header });
    codes.push("SIGNATURE_TIMESTAMP");
    verify.push({ ...base, nowMs, header: null });
    codes.push("SIGNATURE_MISSING");
    verify.push({
      ...base,
      nowMs,
      header: vector.header.replace(/^t=\d+/, "t=abc"),
    });
    codes.push("SIGNATURE_MISSING");
    if (vector.body !== null) {
      // Only a request may be bodyless, so only a body can be read the other way.
      verify.push({
        ...base,
        direction: vector.direction === "request" ? "response" : "request",
        nowMs,
        header: vector.header,
      });
      codes.push("SIGNATURE_INVALID");
    }
    verify.push({
      ...base,
      secrets: [WRONG_SECRET],
      nowMs,
      header: vector.header,
    });
    codes.push("SIGNATURE_INVALID");
    if (vector.secrets.length > 1) {
      // Any key of the list verifies, whatever its place.
      verify.push({
        ...base,
        secrets: [...vector.secrets].reverse(),
        nowMs,
        header: vector.header,
      });
      codes.push("OK");
    }
  }
  return {
    input: {
      sign: signatures.map(
        ({ title: _title, header: _header, ...rest }) => rest,
      ),
      verify,
      secretHash: [secretHash.secret],
      frames: frames.map(({ frame: _frame, ...rest }) => rest),
    },
    expected: {
      sign: signatures.map((vector) => vector.header),
      verify: codes,
      secretHash: [secretHash.secretHash],
      frames: frames.map((vector) => vector.frame),
    },
  };
}

/** Runs `<command> --self-test` with `input` on stdin, and parses its answer. */
export async function runSelfTest(
  spec: ExternalExecutorSpec,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const command = [...spec.command, "--self-test"];
  const proc = Bun.spawn(
    spec.container === undefined
      ? command
      : containerCommand(spec, command, { stdin: true }),
    {
      cwd: spec.cwd,
      env: { ...process.env, ...spec.env },
      stdin: new TextEncoder().encode(JSON.stringify(input)),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`--self-test exited ${code}: ${err.slice(-2_000)}`);
  }
  const line = out
    .split("\n")
    .map((entry) => entry.trim())
    .findLast((entry) => entry.startsWith("{"));
  if (line === undefined) {
    throw new Error(`--self-test printed no JSON: ${out.slice(-2_000)}`);
  }
  return JSON.parse(line) as Record<string, unknown>;
}

// ── The checks ──────────────────────────────────────────────────────────

/** A job for the shared instance, unique per call. */
function fresh(overrides: Partial<RemoteInvokeJob> = {}): RemoteInvokeJob {
  return job(overrides);
}

/** Data that a careless JSON round trip would change. */
const AWKWARD = {
  text: 'café ☕ — "quoted" \\ back\nline',
  numbers: [0, -1, 2.5, 1e21, -3e-7, 9_007_199_254_740_991],
  nested: { list: [{ empty: {} }, [], null, true, false] },
  unicode: "\u0000\u001F\u2028😀",
};

const CHECKS: ConformanceCheck[] = [
  // configuration
  {
    id: "config.short-secret",
    group: "config",
    run: async (ctx) => {
      // A key shorter than 32 bytes is refused at start, before it listens.
      await expect(
        ctx.spawn({ EXECUTOR_SECRET: `${ctx.secret},too-short-a-key` }),
      ).rejects.toThrow();
    },
  },
  // probes
  {
    id: "probes.healthz",
    group: "probes",
    run: async (ctx) => {
      for (const url of [
        under(ctx.url, "healthz"),
        atRoot(ctx.url, "healthz"),
      ]) {
        const response = await fetch(url);
        expect(response.status, url).toBe(200);
        expect(await response.json()).toEqual({ ok: true });
      }
    },
  },
  {
    id: "probes.readyz",
    group: "probes",
    run: async (ctx) => {
      for (const url of [under(ctx.url, "readyz"), atRoot(ctx.url, "readyz")]) {
        const response = await fetch(url);
        expect(response.status, url).toBe(200);
        expect(await response.json()).toEqual({ ready: true });
      }
    },
  },
  {
    id: "probes.head",
    group: "probes",
    run: async (ctx) => {
      const response = await fetch(ctx.url, { method: "HEAD" });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
    },
  },
  // handshake
  {
    id: "handshake.public",
    group: "handshake",
    run: async (ctx) => {
      const response = await fetch(ctx.url, {
        headers: { "bun-jobs-protocol": "1" },
      });
      const answer = await read(response, ctx.secret);
      expect(answer.status).toBe(200);
      expect(answer.hasSignature).toBe(false);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(answer.body).toMatchObject({
        v: 1,
        op: "handshake",
        authenticated: null,
      });
      expect(answer.body.protocols).toContain(1);
      expect(typeof answer.body.maxBatch).toBe("number");
      expect(typeof answer.body.maxDurationMs).toBe("number");
      expect(typeof answer.body.now).toBe("number");
      for (const full of ["names", "features", "secretHash", "maxBodyBytes"]) {
        expect(
          answer.body,
          `the public document leaves out ${full}`,
        ).not.toHaveProperty(full);
      }
    },
  },
  {
    id: "handshake.full",
    group: "handshake",
    run: async (ctx) => {
      const request = await signedGet(ctx.url, { secret: ctx.secret });
      const id = request.headers.get("bun-jobs-id");
      const response = await fetch(request);
      const answer = await read(response, ctx.secret);
      expect(answer.status).toBe(200);
      expect(answer.signed, "the full handshake is signed as a response").toBe(
        true,
      );
      expect(response.headers.get("bun-jobs-id")).toBe(id);
      expect(answer.body).toMatchObject({
        v: 1,
        op: "handshake",
        authenticated: true,
      });
      expect(answer.body.names).toEqual(
        expect.arrayContaining(["echo", "progress", "fail", "fatal", "slow"]),
      );
      expect(typeof answer.body.sdk).toBe("string");
      expect(typeof answer.body.maxBodyBytes).toBe("number");
      expect(typeof answer.body.features).toBe("object");
      const digest = new Bun.CryptoHasher("sha256")
        .update(ctx.secret)
        .digest("hex");
      expect(answer.body.secretHash).toBe(digest);
    },
  },
  {
    id: "handshake.wrong-key",
    group: "handshake",
    run: async (ctx) => {
      const answer = await read(
        await fetch(await signedGet(ctx.url, { secret: WRONG_SECRET })),
        ctx.secret,
      );
      expect(answer.status).toBe(200);
      expect(answer.body.authenticated).toBe(false);
      expect(answer.hasSignature).toBe(false);
      expect(answer.body).not.toHaveProperty("names");
    },
  },
  // signing
  {
    id: "signing.answer",
    group: "signing",
    run: async (ctx) => {
      const envelope = ping();
      const response = await post(ctx, envelope);
      const answer = await read(response, ctx.secret);
      expect(answer.status).toBe(200);
      expect(answer.signed, "a pong is signed as a response").toBe(true);
      expect(response.headers.get("bun-jobs-id")).toBe(envelope.id);
      expect(response.headers.get("bun-jobs-protocol")).toBe("1");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(answer.body).toMatchObject({ v: 1, op: "pong", id: envelope.id });
      // Signed as a response, it must not verify as a request.
      const text = JSON.stringify(answer.body);
      const asRequest = await verifyEnvelope(
        text,
        response.headers.get("bun-jobs-signature"),
        { direction: "request", secret: ctx.secret },
      );
      expect(asRequest.ok).toBe(false);
    },
  },
  {
    id: "signing.missing",
    group: "signing",
    run: async (ctx) => {
      await expectProblem(
        ctx,
        await post(ctx, ping(), { unsigned: true }),
        401,
        "SIGNATURE_MISSING",
        false,
      );
      await expectProblem(
        ctx,
        await post(ctx, ping(), {
          unsigned: true,
          headers: { "bun-jobs-signature": "t=1,v2=abc" },
        }),
        401,
        "SIGNATURE_MISSING",
        false,
      );
    },
  },
  {
    id: "signing.wrong-key",
    group: "signing",
    run: async (ctx) => {
      await expectProblem(
        ctx,
        await post(ctx, ping(), { secret: WRONG_SECRET }),
        401,
        "SIGNATURE_INVALID",
        false,
      );
    },
  },
  {
    id: "signing.mutated-body",
    group: "signing",
    run: async (ctx) => {
      const signed = await signedPost(ctx.url, ping(), { secret: ctx.secret });
      const other = JSON.stringify(ping());
      const response = await fetch(ctx.url, {
        method: "POST",
        headers: signed.headers,
        body: other,
      });
      await expectProblem(ctx, response, 401, "SIGNATURE_INVALID", false);
    },
  },
  {
    id: "signing.direction",
    group: "signing",
    run: async (ctx) => {
      await expectProblem(
        ctx,
        await post(ctx, ping(), { direction: "response" }),
        401,
        "SIGNATURE_INVALID",
        false,
      );
    },
  },
  {
    id: "signing.timestamp",
    group: "signing",
    run: async (ctx) => {
      for (const skew of [301_000, -301_000]) {
        await expectProblem(
          ctx,
          await post(ctx, ping(), { now: Date.now() + skew }),
          401,
          "SIGNATURE_TIMESTAMP",
          false,
        );
      }
      // Inside the window, either way, is fine.
      for (const skew of [250_000, -250_000]) {
        const answer = await read(
          await post(ctx, ping(), { now: Date.now() + skew }),
          ctx.secret,
        );
        expect(answer.status, `a ${skew / 1000} s skew is accepted`).toBe(200);
      }
    },
  },
  {
    id: "signing.replay",
    group: "signing",
    feature: "replay-protection",
    run: async (ctx) => {
      const signed = await signedPost(ctx.url, ping(), { secret: ctx.secret });
      const text = await signed.text();
      const again = () =>
        fetch(signed.url, {
          method: "POST",
          headers: signed.headers,
          body: text,
        });
      expect((await again()).status).toBe(200);
      await expectProblem(ctx, await again(), 401, "REPLAYED", false);
    },
  },
  {
    id: "signing.rotation",
    group: "signing",
    run: async (ctx) => {
      const current = "rotated-secret-0123456789abcdefghij";
      const spawned = await ctx.spawn({
        EXECUTOR_SECRET: `${current},${ctx.secret}`,
      });
      // Signed with the older key: accepted, and answered with the first.
      const response = await fetch(
        await signedPost(spawned.url, ping(), { secret: ctx.secret }),
      );
      const text = await response.text();
      expect(response.status, text).toBe(200);
      const header = response.headers.get("bun-jobs-signature");
      const byCurrent = await verifyEnvelope(text, header, {
        direction: "response",
        secret: current,
      });
      expect(byCurrent.ok, "the first key signs the answer").toBe(true);
      const byOld = await verifyEnvelope(text, header, {
        direction: "response",
        secret: ctx.secret,
      });
      expect(byOld.ok, "the older key does not sign it").toBe(false);
    },
  },
  // versions
  {
    id: "versions.header",
    group: "versions",
    run: async (ctx) => {
      const body = await expectProblem(
        ctx,
        await post(ctx, ping(), { headers: { "bun-jobs-protocol": "2" } }),
        400,
        "UNSUPPORTED_PROTOCOL",
        false,
      );
      expect(body.supported).toEqual([1]);
    },
  },
  {
    id: "versions.body",
    group: "versions",
    run: async (ctx) => {
      const body = await expectProblem(
        ctx,
        await post(ctx, { ...ping(), v: 2 }),
        400,
        "UNSUPPORTED_PROTOCOL",
        true,
      );
      expect(body.supported).toEqual([1]);
    },
  },
  // limits and shape
  {
    id: "shape.too-large",
    group: "shape",
    run: async (ctx) => {
      const max = Number(ctx.handshake.maxBodyBytes);
      const big = JSON.stringify({ ...ping(), pad: "x".repeat(max) });
      await expectProblem(ctx, await post(ctx, big), 413, "TOO_LARGE", false);
    },
  },
  {
    id: "shape.not-json",
    group: "shape",
    run: async (ctx) => {
      await expectProblem(
        ctx,
        await post(ctx, "{ not json"),
        400,
        "VALIDATION",
        true,
      );
    },
  },
  {
    id: "shape.missing-member",
    group: "shape",
    run: async (ctx) => {
      const { jobs: _jobs, ...envelope } = invoke([fresh()]);
      await expectProblem(
        ctx,
        await post(ctx, envelope),
        400,
        "VALIDATION",
        true,
      );
      const bad = invoke([fresh({ attempt: 0 })]);
      await expectProblem(ctx, await post(ctx, bad), 400, "VALIDATION", true);
      const fence = invoke([fresh({ fence: "no colon" })]);
      await expectProblem(ctx, await post(ctx, fence), 400, "VALIDATION", true);
    },
  },
  {
    id: "shape.duplicate-job",
    group: "shape",
    run: async (ctx) => {
      const one = fresh();
      await expectProblem(
        ctx,
        await post(ctx, invoke([one, { ...one }])),
        400,
        "VALIDATION",
        true,
      );
    },
  },
  {
    id: "shape.unknown-op",
    group: "shape",
    run: async (ctx) => {
      await expectProblem(
        ctx,
        await post(ctx, { v: 1, op: "dance", id: nextId("op") }),
        400,
        "UNSUPPORTED_OP",
        true,
      );
      // An answer's op re-signed as a request is not a request.
      await expectProblem(
        ctx,
        await post(ctx, {
          v: 1,
          op: "invoke-result",
          id: nextId("op"),
          now: Date.now(),
          outcomes: [],
        }),
        400,
        "UNSUPPORTED_OP",
        true,
      );
    },
  },
  {
    id: "shape.method",
    group: "shape",
    run: async (ctx) => {
      const response = await fetch(ctx.url, { method: "PUT", body: "{}" });
      await expectProblem(ctx, response, 405, "UNSUPPORTED_OP", false);
      expect(response.headers.get("allow") ?? "").toContain("POST");
    },
  },
  // invoke
  {
    id: "invoke.echo",
    group: "invoke",
    run: async (ctx) => {
      const sent = fresh({ name: "echo", data: AWKWARD });
      const answer = await outcome(ctx, sent);
      expect(answer).toMatchObject({
        op: "result",
        job: sent.id,
        attempt: 1,
        fence: sent.fence,
        status: "completed",
      });
      expect(answer.result).toEqual(AWKWARD);
      expect(typeof answer.durationMs).toBe("number");
    },
  },
  {
    id: "invoke.progress-and-logs",
    group: "invoke",
    run: async (ctx) => {
      const answer = await outcome(ctx, fresh({ name: "progress" }));
      expect(answer).toMatchObject({
        op: "result",
        status: "completed",
        progress: 50,
        result: { done: true },
      });
      expect(answer.logs.map((entry: { line: string }) => entry.line)).toEqual([
        "half way",
      ]);
      expect(typeof answer.logs[0].at).toBe("number");
    },
  },
  {
    id: "invoke.fail",
    group: "invoke",
    run: async (ctx) => {
      const answer = await outcome(
        ctx,
        fresh({ name: "fail", data: { message: "boom" } }),
      );
      expect(answer).toMatchObject({ op: "fail", status: "failed" });
      expect(answer.error.message).toBe("boom");
      expect(typeof answer.error.name).toBe("string");
    },
  },
  {
    id: "invoke.fatal",
    group: "invoke",
    run: async (ctx) => {
      const answer = await outcome(ctx, fresh({ name: "fatal" }));
      expect(answer).toMatchObject({ op: "fail", status: "failed-fatal" });
      expect(answer.error.name).toBe("UnrecoverableJobError");
    },
  },
  {
    id: "invoke.unknown-name",
    group: "invoke",
    run: async (ctx) => {
      const sent = fresh({ name: "no-such-job" });
      const answer = await outcome(ctx, sent);
      expect(answer).toMatchObject({
        op: "fail",
        job: sent.id,
        status: "handler-not-found",
      });
      expect(answer.error.name).toBe("HandlerNotFoundError");
      expect(runsOf(ctx, sent.id)).toBe(0);
    },
  },
  {
    id: "invoke.batch",
    group: "invoke",
    run: async (ctx) => {
      const spawned = await ctx.spawn({ EXECUTOR_MAX_BATCH: "1" });
      const one = fresh();
      const two = fresh();
      const answer = await read(
        await fetch(
          await signedPost(spawned.url, invoke([one, two]), {
            secret: ctx.secret,
          }),
        ),
        ctx.secret,
      );
      expect(answer.status).toBe(200);
      const outcomes = answer.body.outcomes as any[];
      expect(outcomes).toHaveLength(2);
      const byJob = new Map(outcomes.map((entry) => [entry.job, entry]));
      expect(byJob.get(one.id)?.op).toBe("result");
      expect(byJob.get(two.id)).toMatchObject({ op: "rejected", code: "BUSY" });
    },
  },
  {
    id: "invoke.client-gone",
    group: "invoke",
    timeoutMs: 20_000,
    run: async (ctx) => {
      // A worker that gives up on an answer closes its connection; the
      // executor's reply then meets a closed socket. That is normal, and
      // must not reach its stderr as a stack trace.
      const spawned = await ctx.spawn();
      const ms = 400;
      for (let round = 0; round < 3; round += 1) {
        const job = fresh({ name: "slow", data: { ms } });
        const leaving = new AbortController();
        const answer = fetch(
          await signedPost(spawned.url, invoke([job]), { secret: ctx.secret }),
          { signal: leaving.signal },
        ).catch(() => null);
        await started(spawned, job.id);
        leaving.abort();
        await answer;
        // The job ends, and its answer is written to the closed connection.
        await Bun.sleep(ms + 400);
      }
      const still = await read(
        await fetch(
          await signedPost(spawned.url, ping(), { secret: ctx.secret }),
        ),
        ctx.secret,
      );
      expect(still.status, "it still answers after its peers left").toBe(200);
      const trace = STACK_TRACE.exec(spawned.output);
      expect(
        trace?.[0] ?? null,
        `a peer leaving before its answer printed a stack trace:\n${spawned.output.slice(-2_000)}`,
      ).toBeNull();
    },
  },
  {
    id: "invoke.capacity",
    group: "invoke",
    run: async (ctx) => {
      const spawned = await ctx.spawn({ EXECUTOR_MAX_CONCURRENCY: "1" });
      const holding = fresh({ name: "slow", data: { ms: 3_000 } });
      const held = fetch(
        await signedPost(spawned.url, invoke([holding]), {
          secret: ctx.secret,
        }),
      );
      await started(spawned, holding.id);
      const turned = await read(
        await fetch(
          await signedPost(spawned.url, invoke([fresh()]), {
            secret: ctx.secret,
          }),
        ),
        ctx.secret,
      );
      const [first] = turned.body.outcomes as any[];
      expect(first).toMatchObject({ op: "rejected", code: "BUSY" });
      expect(first.retryAfterMs).toBeGreaterThan(0);
      expect(turned.body.capacity).toMatchObject({ inFlight: 1, max: 1 });
      const ready = await fetch(under(spawned.url, "readyz"));
      expect(ready.status).toBe(503);
      expect(((await ready.json()) as { reason?: string }).reason).toBe("busy");
      await held.catch(() => {});
    },
  },
  // time
  {
    id: "time.timeout",
    group: "time",
    run: async (ctx) => {
      const begun = Date.now();
      const answer = await outcome(
        ctx,
        fresh({ name: "slow", data: { ms: 10_000 }, timeoutMs: 300 }),
      );
      const took = Date.now() - begun;
      expect(answer).toMatchObject({ op: "fail", status: "failed" });
      expect(answer.error.name).toBe("JobTimeoutError");
      expect(took).toBeGreaterThanOrEqual(250);
      expect(took).toBeLessThan(5_000);
    },
  },
  {
    id: "time.worker-clock",
    group: "time",
    run: async (ctx) => {
      // The worker's clock is an hour behind: its deadline is 400 ms after
      // its own now, which an executor reading its own clock would see as
      // long past.
      const now = Date.now() - 3_600_000;
      const begun = Date.now();
      const answer = await outcome(
        ctx,
        fresh({ name: "slow", data: { ms: 10_000 } }),
        { now, deadlineAt: now + 400 },
      );
      const took = Date.now() - begun;
      expect(answer).toMatchObject({ op: "fail", status: "failed" });
      expect(
        took,
        "the attempt ran for the deadline's 400 ms",
      ).toBeGreaterThanOrEqual(300);
      expect(took).toBeLessThan(5_000);
    },
  },
  // idempotency
  {
    id: "idempotency.redelivery",
    group: "idempotency",
    feature: "idempotency",
    run: async (ctx) => {
      const sent = fresh({ name: "echo", data: { n: 1 } });
      const first = await outcome(ctx, sent);
      const again = await outcome(ctx, { ...sent, delivery: 2 });
      expect(again).toEqual(first);
      await Bun.sleep(100);
      expect(runsOf(ctx, sent.id), "a redelivery is answered, not run").toBe(1);
    },
  },
  {
    id: "idempotency.join",
    group: "idempotency",
    feature: "idempotency",
    run: async (ctx) => {
      const sent = fresh({ name: "slow", data: { ms: 800 } });
      const first = outcome(ctx, sent);
      await started(ctx.executor, sent.id);
      const again = await outcome(ctx, { ...sent, delivery: 2 });
      expect(again).toMatchObject({ op: "result", status: "completed" });
      expect(await first).toMatchObject({ op: "result", status: "completed" });
      expect(runsOf(ctx, sent.id), "a redelivery while running joins it").toBe(
        1,
      );
    },
  },
  // fencing
  {
    id: "fencing.stale",
    group: "fencing",
    feature: "fencing",
    run: async (ctx) => {
      const id = nextId("job");
      const newer = await outcome(
        ctx,
        fresh({
          id,
          attempt: 2,
          idempotencyKey: `ns:q:${id}:2`,
          fence: `tok-new:${3_000}`,
        }),
      );
      expect(newer.op).toBe("result");
      const older = await outcome(
        ctx,
        fresh({
          id,
          attempt: 1,
          idempotencyKey: `ns:q:${id}:1`,
          fence: `tok-old:${2_000}`,
        }),
      );
      expect(older).toMatchObject({
        op: "rejected",
        code: "STALE_FENCE",
        job: id,
        fence: "tok-old:2000",
      });
      expect(runsOf(ctx, id)).toBe(1);
    },
  },
  {
    id: "fencing.unordered",
    group: "fencing",
    feature: "fencing",
    run: async (ctx) => {
      const id = nextId("job");
      const one = await outcome(
        ctx,
        fresh({
          id,
          attempt: 1,
          idempotencyKey: `ns:q:${id}:1`,
          fence: "tok-a:5000",
        }),
      );
      const two = await outcome(
        ctx,
        fresh({
          id,
          attempt: 2,
          idempotencyKey: `ns:q:${id}:2`,
          fence: "tok-b:5000",
        }),
      );
      expect(one.op).toBe("result");
      expect(two.op, "two claims at one instant are both let through").toBe(
        "result",
      );
    },
  },
  // status and cancel
  {
    id: "status.done-and-unknown",
    group: "status",
    feature: "attempt-status",
    run: async (ctx) => {
      const sent = fresh({ name: "echo", data: { kept: true } });
      await outcome(ctx, sent);
      const ref = (id: string) => ({
        queue: { ns: "ns", queue: "q" },
        job: id,
        attempt: 1,
      });
      const envelope = {
        v: 1,
        op: "status",
        id: nextId("st"),
        jobs: [ref(sent.id), ref(nextId("never"))],
      };
      const answer = await read(await post(ctx, envelope), ctx.secret);
      expect(answer.signed).toBe(true);
      expect(answer.body).toMatchObject({
        op: "status-result",
        id: envelope.id,
      });
      const [done, unknown] = answer.body.jobs as any[];
      expect(done).toMatchObject({ ...ref(sent.id), state: "done" });
      expect(done.outcome).toMatchObject({
        op: "result",
        status: "completed",
        result: { kept: true },
      });
      expect(done.outcome).not.toHaveProperty("job");
      expect(done.outcome).not.toHaveProperty("attempt");
      expect(unknown).toMatchObject({ state: "unknown" });
    },
  },
  {
    id: "status.running",
    group: "status",
    feature: "attempt-status",
    run: async (ctx) => {
      const sent = fresh({ name: "slow", data: { ms: 1_500 } });
      const running = outcome(ctx, sent);
      await started(ctx.executor, sent.id);
      const answer = await read(
        await post(ctx, {
          v: 1,
          op: "status",
          id: nextId("st"),
          jobs: [{ queue: { ns: "ns", queue: "q" }, job: sent.id, attempt: 1 }],
        }),
        ctx.secret,
      );
      expect(answer.body.jobs[0].state).toBe("running");
      await running;
    },
  },
  {
    id: "cancel.running",
    group: "cancel",
    feature: "cancel",
    run: async (ctx) => {
      const sent = fresh({ name: "slow", data: { ms: 30_000 } });
      const running = outcome(ctx, sent);
      await started(ctx.executor, sent.id);
      const envelope = {
        v: 1,
        op: "cancel",
        id: nextId("c"),
        jobs: [{ queue: { ns: "ns", queue: "q" }, job: sent.id, attempt: 1 }],
        reason: "cancelled",
      };
      const answer = await read(await post(ctx, envelope), ctx.secret);
      expect(answer.signed).toBe(true);
      expect(answer.body).toMatchObject({
        op: "cancel-result",
        id: envelope.id,
      });
      expect(answer.body.jobs[0]).toMatchObject({
        job: sent.id,
        cancelled: true,
      });
      const begun = Date.now();
      expect(await running).toMatchObject({ op: "fail", job: sent.id });
      expect(Date.now() - begun).toBeLessThan(3_000);
    },
  },
  {
    id: "cancel.unknown",
    group: "cancel",
    feature: "cancel",
    run: async (ctx) => {
      const answer = await read(
        await post(ctx, {
          v: 1,
          op: "cancel",
          id: nextId("c"),
          jobs: [
            { queue: { ns: "ns", queue: "q" }, job: nextId("x"), attempt: 1 },
          ],
          reason: "timeout",
        }),
        ctx.secret,
      );
      expect(answer.body.jobs[0].cancelled).toBe(false);
    },
  },
  // ping, health, canary
  {
    id: "ping.pong",
    group: "health",
    run: async (ctx) => {
      const answer = await read(await post(ctx, ping()), ctx.secret);
      expect(answer.body.op).toBe("pong");
      expect(typeof answer.body.capacity.inFlight).toBe("number");
      expect(typeof answer.body.capacity.max).toBe("number");
      expect(typeof answer.body.capacity.accepting).toBe("boolean");
    },
  },
  {
    id: "health.result",
    group: "health",
    feature: "health",
    run: async (ctx) => {
      const envelope = { v: 1, op: "health", id: nextId("h") };
      const answer = await read(await post(ctx, envelope), ctx.secret);
      expect(answer.signed).toBe(true);
      expect(answer.body).toMatchObject({
        op: "health-result",
        id: envelope.id,
        ok: true,
      });
      expect(Array.isArray(answer.body.checks)).toBe(true);
      expect(typeof answer.body.capacity.max).toBe("number");
    },
  },
  {
    id: "canary.runs",
    group: "health",
    feature: "canary",
    run: async (ctx) => {
      const answer = await outcome(
        ctx,
        fresh({
          name: "bun-jobs:canary",
          data: { nonce: "n-123", steps: 3, stepMs: 50 },
        }),
      );
      expect(answer).toMatchObject({
        op: "result",
        status: "completed",
        progress: 100,
        result: { nonce: "n-123", checks: [] },
      });
      expect(
        answer.logs.map((entry: { line: string }) => entry.line),
      ).toContain("canary n-123");
    },
  },
  {
    id: "canary.malformed",
    group: "health",
    feature: "canary",
    run: async (ctx) => {
      const malformed: JsonValue[] = [
        { nonce: 5 },
        { nonce: "n", steps: 11 },
        null,
      ];
      for (const data of malformed) {
        const answer = await outcome(
          ctx,
          fresh({ name: "bun-jobs:canary", data }),
        );
        expect(answer, JSON.stringify(data)).toMatchObject({
          op: "fail",
          status: "failed-fatal",
        });
      }
    },
  },
  // stream
  {
    id: "stream.sse",
    group: "stream",
    feature: "progress-stream",
    run: async (ctx) => {
      const envelope = invoke([fresh({ name: "progress" })]);
      const response = await streamInvoke(ctx, envelope);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type") ?? "").toStartWith(
        "text/event-stream",
      );
      expect(response.headers.get("bun-jobs-signature")).toBeNull();
      expect(response.headers.get("bun-jobs-id")).toBe(envelope.id);
      expect(response.headers.get("cache-control")).toContain("no-transform");
      expect(response.headers.get("x-accel-buffering")).toBe("no");
      const stream = await readStream(ctx, response, envelope.id);
      expect(stream.comments[0], "the stream opens with : open").toBe("open");
      expectWellFormed(stream);
      const ops = stream.frames.map((frame) => frame.message.op);
      expect(ops.filter((op) => op !== "heartbeat")).toEqual([
        "accepted",
        "progress",
        "log",
        "result",
        "close",
      ]);
      const byOp = (op: string) =>
        stream.frames.find((frame) => frame.message.op === op)!.message;
      expect(byOp("accepted")).toMatchObject({
        job: envelope.jobs[0].id,
        attempt: 1,
      });
      expect(byOp("progress")).toMatchObject({ pseq: 1, progress: 50 });
      expect(byOp("log")).toMatchObject({ message: "half way" });
      expect(byOp("result")).toMatchObject({
        status: "completed",
        result: { done: true },
        fence: envelope.jobs[0].fence,
      });
    },
  },
  {
    id: "stream.ndjson",
    group: "stream",
    feature: "progress-stream",
    run: async (ctx) => {
      const envelope = invoke([fresh({ name: "echo", data: { n: 7 } })]);
      const response = await streamInvoke(
        ctx,
        envelope,
        "application/x-ndjson, application/json;q=0.1",
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type") ?? "").toStartWith(
        "application/x-ndjson",
      );
      const stream = await readStream(ctx, response, envelope.id);
      expectWellFormed(stream);
      expect(
        stream.frames.find((frame) => frame.message.op === "result")?.message
          .result,
      ).toEqual({ n: 7 });
    },
  },
  {
    id: "stream.live",
    group: "stream",
    feature: "progress-stream",
    run: async (ctx) => {
      const spawned = await ctx.spawn({ EXECUTOR_HEARTBEAT_MS: "1000" });
      const envelope = invoke([
        fresh({ name: "slow", data: { ms: 2_500, everyMs: 800 } }),
      ]);
      const begun = Date.now();
      const response = await fetch(
        await signedPost(spawned.url, envelope, {
          secret: ctx.secret,
          headers: { accept: STREAM_ACCEPT },
        }),
      );
      const stream = await readStream(ctx, response, envelope.id);
      expect(stream.firstAt - begun, "the stream opens at once").toBeLessThan(
        800,
      );
      expectWellFormed(stream);
      const beats = stream.frames.filter(
        (frame) => frame.message.op === "heartbeat",
      );
      expect(beats.length, "a quiet job is heartbeaten").toBeGreaterThan(0);
      expect(
        beats[0].message.running.map((entry: { job: string }) => entry.job),
      ).toContain(envelope.jobs[0].id);
      const progress = stream.frames.filter(
        (frame) => frame.message.op === "progress",
      );
      expect(progress.length).toBeGreaterThanOrEqual(2);
      const result = stream.frames.find(
        (frame) => frame.message.op === "result",
      )!;
      expect(
        result.at - progress[0].at,
        "progress arrives while the job runs, not with its result",
      ).toBeGreaterThan(200);
    },
  },
  {
    id: "stream.reattach",
    group: "stream",
    feature: "stream-resume",
    run: async (ctx) => {
      const envelope = invoke([fresh({ name: "progress" })]);
      const original = await readStream(
        ctx,
        await streamInvoke(ctx, envelope),
        envelope.id,
      );
      const again = await reattach(ctx, envelope.id, "2");
      expect(again.status).toBe(200);
      const rest = await readStream(ctx, again, envelope.id);
      expect(rest.frames.map((frame) => frame.line)).toEqual(
        original.frames.slice(2).map((frame) => frame.line),
      );
      await expectProblem(
        ctx,
        await reattach(ctx, nextId("gone"), "0"),
        404,
        "ATTEMPT_UNKNOWN",
        true,
      );
      await expectProblem(
        ctx,
        await reattach(ctx, envelope.id, "1", { last: "2" }),
        401,
        "SIGNATURE_INVALID",
        false,
      );
    },
  },
  // drain
  {
    id: "drain.sigterm",
    group: "drain",
    timeoutMs: 20_000,
    run: async (ctx) => {
      const spawned = await ctx.spawn({ EXECUTOR_DRAIN_GRACE_MS: "5000" });
      const holding = fresh({ name: "slow", data: { ms: 1_500 } });
      const held = fetch(
        await signedPost(spawned.url, invoke([holding]), {
          secret: ctx.secret,
        }),
      ).then((response) => read(response, ctx.secret));
      await started(spawned, holding.id);
      await spawned.stop();
      await waitFor(
        async () => (await fetch(under(spawned.url, "readyz"))).status === 503,
        { timeout: 2_000, message: "/readyz never answered 503 after SIGTERM" },
      );
      const ready = await fetch(under(spawned.url, "readyz"));
      expect(await ready.json()).toMatchObject({
        ready: false,
        reason: "draining",
      });
      const turned = await read(
        await fetch(
          await signedPost(spawned.url, invoke([fresh()]), {
            secret: ctx.secret,
          }),
        ),
        ctx.secret,
      );
      expect(turned.body.outcomes[0]).toMatchObject({
        op: "rejected",
        code: "DRAINING",
      });
      const answered = await held;
      expect(answered.body.outcomes[0]).toMatchObject({
        op: "result",
        status: "completed",
      });
      const code = await Promise.race([
        spawned.exited,
        Bun.sleep(8_000).then(() => "running"),
      ]);
      expect(code, "the process exits once drained").toBe(0);
    },
  },
  // end to end
  {
    id: "e2e.http",
    group: "e2e",
    timeoutMs: 30_000,
    run: async (ctx) => {
      await endToEnd(ctx, "http");
    },
  },
  {
    id: "e2e.http-stream",
    group: "e2e",
    feature: "progress-stream",
    timeoutMs: 30_000,
    run: async (ctx) => {
      await endToEnd(ctx, "http-stream");
    },
  },
  {
    id: "frozen.http-stream",
    group: "frozen",
    feature: "progress-stream",
    timeoutMs: 30_000,
    run: async (ctx) => {
      const keepalive = 1_000;
      const silence = 2_000;
      const spawned = await ctx.spawn({
        EXECUTOR_HEARTBEAT_MS: String(keepalive),
      });
      const jobs = new BunJobs({
        namespace: testNamespace("polyglot-frozen"),
        driver: new MemoryDriver(),
      });
      try {
        const remote = jobs.remoteWorker(
          "media",
          {
            url: spawned.url,
            secret: ctx.secret,
            binding: "http-stream",
            heartbeat: {
              keepaliveMs: keepalive,
              livenessTimeoutMs: silence,
              attemptSilenceMs: silence,
            },
            transportRetry: { attempts: 2, maxDelay: 50 },
            health: { canary: false, readinessIntervalMs: 0 },
          },
          { pollInterval: 10, maxBlock: 20, lockDuration: 30_000 },
        );
        void remote.run();
        const queue = jobs.queue("media");
        const added = await queue.add("slow", { ms: 60_000 }, { attempts: 1 });
        await started(spawned, added.id);
        await Bun.sleep(300);
        const frozenAt = Date.now();
        await spawned.freeze();
        await waitFor(
          async () => (await queue.getJob(added.id))?.state === "dead",
          {
            timeout: silence + keepalive + 5_000,
            message: "the frozen executor's attempt was never found lost",
          },
        );
        const record = (await queue.getJob(added.id))!;
        expect(record.failedReason?.name).toBe("RemoteAttemptLostError");
        expect(record.finishedOn! - frozenAt).toBeLessThan(
          silence + keepalive + 1_500,
        );
      } finally {
        await jobs.close();
      }
    },
  },
];

/** A real `RemoteWorker` over `binding` against the executor: results, retries and the end of a fatal job. */
async function endToEnd(
  ctx: CheckContext,
  binding: "http" | "http-stream",
): Promise<void> {
  const jobs = new BunJobs({
    namespace: testNamespace(`polyglot-${binding}`),
    driver: new MemoryDriver(),
  });
  try {
    const remote = jobs.remoteWorker(
      "media",
      {
        url: ctx.url,
        secret: ctx.secret,
        binding,
        // The canary runs before any work: a job completing proves it passed.
        health: { canaryIntervalMs: 0, readinessIntervalMs: 0 },
      },
      { pollInterval: 10, maxBlock: 20 },
    );
    void remote.run();
    const queue = jobs.queue("media");
    const settled = async (id: string, state: string) => {
      await waitFor(async () => (await queue.getJob(id))?.state === state, {
        timeout: 15_000,
        message: async () =>
          `job ${id} never reached ${state}: ${JSON.stringify(await queue.getJob(id))}`,
      });
      return (await queue.getJob(id))!;
    };
    const echo = await queue.add("echo", AWKWARD, { timeout: 10_000 });
    const progress = await queue.add("progress", null, { timeout: 10_000 });
    const failing = await queue.add(
      "fail",
      { message: "nope" },
      { attempts: 2, backoff: 0, timeout: 10_000 },
    );
    const fatal = await queue.add("fatal", null, {
      attempts: 3,
      timeout: 10_000,
    });
    expect((await settled(echo.id, "completed")).returnValue).toEqual(AWKWARD);
    const progressed = await settled(progress.id, "completed");
    expect(progressed.progress).toBe(50);
    expect((await queue.getJobLogs(progress.id)).logs).toContain("half way");
    const failed = await settled(failing.id, "dead");
    expect(failed.attemptsMade).toBe(2);
    expect(failed.failedReason?.message).toBe("nope");
    const ended = await settled(fatal.id, "dead");
    expect(ended.attemptsMade, "a fatal failure is not retried").toBe(1);
  } finally {
    await jobs.close();
  }
}

/** Every check, in order. */
export const CONFORMANCE_CHECKS: readonly ConformanceCheck[] = CHECKS;

// ── Planted faults (the negative controls) ──────────────────────────────

/** Flips the first character of a frame's MAC, if the line holds one. */
function flipFrameMac(line: string): string {
  const match = /^(data: )?BJ1 \d+ \d+ ([\w-])/.exec(line);
  if (match === null) {
    return line;
  }
  const at = match[0].length - 1;
  return `${line.slice(0, at)}${line[at] === "A" ? "B" : "A"}${line.slice(at + 1)}`;
}

/**
 * A proxy that breaks every MAC the executor sends: the last hex digit of
 * each answer's `bun-jobs-signature`, and the first character of each
 * streamed frame's MAC. In front of a conforming executor it must make the
 * signed-answer and stream checks fail.
 */
export function macFlippingProxy(origin: string): HttpProxy {
  return interceptingHttpProxy(origin, async (request, forward) => {
    const response = await forward(request);
    const headers = new Headers(response.headers);
    const signature = headers.get("bun-jobs-signature");
    if (signature !== null) {
      headers.set(
        "bun-jobs-signature",
        signature.slice(0, -1) + (signature.endsWith("0") ? "1" : "0"),
      );
    }
    headers.delete("content-length");
    const type = headers.get("content-type") ?? "";
    if (
      response.body === null ||
      !(
        type.startsWith("text/event-stream") ||
        type.startsWith("application/x-ndjson")
      )
    ) {
      return new Response(await response.arrayBuffer(), {
        status: response.status,
        headers,
      });
    }
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let pending = "";
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          pending += decoder.decode(chunk, { stream: true });
          const end = pending.lastIndexOf("\n");
          if (end < 0) {
            return;
          }
          const whole = pending.slice(0, end + 1);
          pending = pending.slice(end + 1);
          controller.enqueue(
            encoder.encode(whole.split("\n").map(flipFrameMac).join("\n")),
          );
        },
        flush(controller) {
          if (pending.length > 0) {
            controller.enqueue(encoder.encode(flipFrameMac(pending)));
          }
        },
      }),
    );
    return new Response(body, { status: response.status, headers });
  });
}

/**
 * A proxy that holds the secret, as a test can, and makes every invoke's
 * fences newer than the last it passed on, re-signing the request: what an
 * executor that never fences sees. In front of a conforming executor it
 * must make the stale-fence check fail.
 */
export function fenceRewritingProxy(origin: string, secret: string): HttpProxy {
  let claimedAt = 10_000_000_000;
  return interceptingHttpProxy(origin, async (request, forward) => {
    if (request.method !== "POST") {
      return await forward(request);
    }
    const text = await request.text();
    let body: { op?: string; jobs?: { fence?: string }[] };
    try {
      body = JSON.parse(text);
    } catch {
      return await forward(
        new Request(request.url, {
          method: "POST",
          headers: request.headers,
          body: text,
        }),
      );
    }
    if (body.op !== "invoke" || !Array.isArray(body.jobs)) {
      return await forward(
        new Request(request.url, {
          method: "POST",
          headers: request.headers,
          body: text,
        }),
      );
    }
    for (const sent of body.jobs) {
      if (typeof sent.fence === "string") {
        claimedAt += 1;
        sent.fence = `${sent.fence.slice(0, sent.fence.lastIndexOf(":"))}:${claimedAt}`;
      }
    }
    const rewritten = JSON.stringify(body);
    const headers = new Headers(request.headers);
    headers.set(
      "bun-jobs-signature",
      await signEnvelope(rewritten, { direction: "request", secret }),
    );
    return await forward(
      new Request(request.url, { method: "POST", headers, body: rewritten }),
    );
  });
}

// ── Which executor ──────────────────────────────────────────────────────

/** The repository's `executors/` folder. */
export const EXECUTORS_DIR = new URL("../../../../executors/", import.meta.url)
  .pathname;

/** A reference's `executor.json`. */
export interface ExecutorManifest {
  /** The language, as its folder is named. */
  lang: string;
  /** The tools it needs, each found on `PATH`. */
  tools: { name: string; version?: string[] }[];
  /** Commands run in its folder, in order, before it starts. */
  build: string[][];
  /** The command that starts it, in its folder. */
  run: string[];
  /** The bindings it serves. */
  bindings: string[];
  /** Where its tools are not on `PATH`: the same build and run, in an image. */
  docker?: ManifestDocker;
  /** How it serves the `tcp` binding, when it does. */
  tcp?: ManifestTcp;
}

/** A manifest's `tcp` member: the `tcp` binding's server and what it can do. */
export interface ManifestTcp {
  /** The command that starts it, when not the HTTP one with `EXECUTOR_BINDING=tcp`. */
  run?: string[];
  /** The same, in the container. */
  dockerRun?: string[];
  /** The channels it serves besides loopback `tcp`: `unix`, `tcp+tls`. */
  channels: string[];
  /** Whether it seals a plain TCP session (AES-256-GCM). */
  seal: boolean;
}

/** A manifest's `docker` form: its toolchain's official image, and the commands inside it. */
export interface ManifestDocker {
  /** The image, by tag. */
  image: string;
  /** Variables set inside the container (caches under `/cache`, which persists). */
  env?: Record<string, string>;
  /** Commands run in its folder, mounted at `/work`, before it starts. */
  build: string[][];
  /** The command that starts it, in the container. */
  run: string[];
}

/** Where a manifest's executor runs: on the host, in its image, or nowhere (the tool missing). */
export type ExecutorPlace =
  | { where: "host" }
  | { where: "docker"; docker: ManifestDocker }
  | { where: "none"; missing: string };

/** Decides where a manifest's executor runs: the host when its tools are on `PATH`, else its image when `docker` is. */
export function placeOf(manifest: ExecutorManifest): ExecutorPlace {
  const missing = missingTool(manifest);
  if (missing === undefined) {
    return { where: "host" };
  }
  if (manifest.docker !== undefined && Bun.which("docker") !== null) {
    return { where: "docker", docker: manifest.docker };
  }
  return { where: "none", missing };
}

/**
 * A language's persistent cache for its container runs, mounted at `/cache`:
 * beside the checkout, under `_scratch/bunnery/`, since snap Docker reads
 * neither `/tmp` nor a dot-directory.
 */
function cacheDir(lang: string): string {
  const dir = new URL(
    `../../../../../_scratch/bunnery/executors-cache/${lang}`,
    import.meta.url,
  ).pathname;
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** The container a manifest's docker form runs in. */
function containerOf(manifest: ExecutorManifest, docker: ManifestDocker) {
  return {
    image: docker.image,
    env: { HOME: "/tmp", ...docker.env },
    mounts: [`${cacheDir(manifest.lang)}:/cache`],
  };
}

/** Reads `executors/<lang>/executor.json`. */
export function readManifest(lang: string): ExecutorManifest {
  return JSON.parse(
    readFileSync(`${EXECUTORS_DIR}${lang}/executor.json`, "utf8"),
  ) as ExecutorManifest;
}

/** The first tool of a manifest that is not on `PATH`, or `undefined`. */
export function missingTool(manifest: ExecutorManifest): string | undefined {
  return manifest.tools.find((tool) => Bun.which(tool.name) === null)?.name;
}

/**
 * Runs a manifest's build commands in its folder, in its image when its
 * tools are not on `PATH` (pulled first if it is not here); throws with
 * their output on failure.
 */
export async function buildExecutor(manifest: ExecutorManifest): Promise<void> {
  const cwd = `${EXECUTORS_DIR}${manifest.lang}`;
  const place = placeOf(manifest);
  let commands = manifest.build;
  if (place.where === "docker") {
    const container = containerOf(manifest, place.docker);
    const here = Bun.spawnSync(
      ["docker", "image", "inspect", place.docker.image],
      { stdout: "ignore", stderr: "ignore" },
    );
    commands = [
      ...(here.exitCode === 0 ? [] : [["docker", "pull", place.docker.image]]),
      ...place.docker.build.map((command) =>
        containerCommand({ cwd, container }, command),
      ),
    ];
  }
  for (const command of commands) {
    const proc = Bun.spawn(command, {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) {
      throw new Error(
        `${manifest.lang}: \`${command.join(" ")}\` exited ${code}\n${out.slice(-4_000)}${err.slice(-4_000)}`,
      );
    }
  }
}

/** The spec that starts a reference from its manifest: its HTTP server, or with `binding` `"tcp"` its tcp one. */
export function manifestSpec(
  manifest: ExecutorManifest,
  env: Record<string, string> = {},
  binding: "http" | "tcp" = "http",
): ExternalExecutorSpec {
  const place = placeOf(manifest);
  const tcp = binding === "tcp" ? manifest.tcp : undefined;
  const base: ExternalExecutorSpec = {
    label: manifest.lang,
    command: tcp?.run ?? manifest.run,
    cwd: `${EXECUTORS_DIR}${manifest.lang}`,
    env: { EXECUTOR_SECRET: SECRET, EXECUTOR_NAME: manifest.lang, ...env },
  };
  return place.where === "docker"
    ? {
        ...base,
        command: tcp?.dockerRun ?? place.docker.run,
        container: containerOf(manifest, place.docker),
        // A container takes seconds to start.
        readyTimeoutMs: 60_000,
      }
    : base;
}

/** The TypeScript reference under the same contract (`fixtures/processes/conformance-executor.ts`). */
export function bunReferenceSpec(
  env: Record<string, string> = {},
): ExternalExecutorSpec {
  return {
    label: "bun",
    command: [
      process.execPath,
      new URL("../fixtures/processes/conformance-executor.ts", import.meta.url)
        .pathname,
    ],
    env: { EXECUTOR_SECRET: SECRET, EXECUTOR_NAME: "bun", ...env },
  };
}

/** Starts an executor from its spec and reads its full handshake, for the checks' context. */
export async function startForChecks(
  spec: ExternalExecutorSpec,
  cleanups: (() => unknown)[],
  through?: (origin: string) => HttpProxy,
): Promise<CheckContext> {
  const secret = spec.env?.EXECUTOR_SECRET?.split(",")[0] ?? SECRET;
  const executor = await spawnExternalExecutor(spec);
  cleanups.push(() => executor.kill());
  let url = executor.url;
  if (through !== undefined) {
    const proxy = through(new URL(executor.url).origin);
    cleanups.push(() => proxy.stop());
    url = `${proxy.origin}${new URL(executor.url).pathname}`;
  }
  const answer = await read(
    await fetch(await signedGet(executor.url, { secret })),
    secret,
  );
  if (answer.body?.authenticated !== true) {
    throw new Error(
      `the ${spec.label} executor's signed handshake did not authenticate: ${JSON.stringify(answer.body)}`,
    );
  }
  const handshake = answer.body as Record<string, any>;
  const extra: SpawnedExecutor[] = [];
  return {
    label: spec.label,
    url,
    secret,
    handshake,
    features: new Set(Object.keys(handshake.features ?? {})),
    executor,
    spawn: async (env = {}) => {
      const spawned = await spawnExternalExecutor({
        ...spec,
        env: { ...spec.env, ...env },
      });
      extra.push(spawned);
      cleanups.push(() => spawned.kill());
      return spawned;
    },
  };
}
