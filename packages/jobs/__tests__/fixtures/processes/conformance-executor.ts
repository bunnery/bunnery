/**
 * The TypeScript reference executor under the contract every executor in
 * `executors/<lang>/` keeps, so the conformance checks are proved on it
 * before they judge another language's.
 *
 * - Configured by the `EXECUTOR_*` variables: `SECRET` (a comma list, the
 *   first signing), `NAME`, `HOST`, `PORT`, `PATH`, `HEARTBEAT_MS`,
 *   `MAX_CONCURRENCY`, `MAX_BATCH`, `MAX_DURATION_MS`, `MAX_BODY_BYTES`,
 *   `DRAIN_GRACE_MS`; with `BINDING` `tcp` it serves the `tcp` binding
 *   instead, on `HOST` and `PORT`, on `UNIX` (a socket path), or with TLS
 *   when `TLS_CERT` and `TLS_KEY` name PEM files.
 * - Its handlers: `echo`, `progress`, `fail`, `fatal`, `slow`.
 * - It prints `{"listening":…}` once and `{"ran":…}` per job start, and
 *   drains on SIGTERM, then exits.
 * - With `--self-test` it reads the signing and frame inputs on stdin and
 *   prints what it computes (see `executorConformance.ts` and, for the
 *   binary frames, `executorTcpConformance.ts`).
 */
import process from "node:process";
import { UnrecoverableJobError } from "../../../lib/index";
import {
  createRemoteExecutor,
  signEnvelope,
  verifyEnvelope,
} from "../../../lib/remote/index";
import {
  binaryFramePayload,
  decodeBinaryFrame,
  encodeBinaryPayload,
  sessionCiphers,
  sessionKeys,
} from "../../../lib/remote/protocol/binary";
import { frameMacInput, toBase64Url } from "../../../lib/remote/protocol/frame";
import { serveHttp, serveTcp } from "../../../lib/remote/serve/index";

/** One environment variable as a whole number, or its default. */
function integer(name: string, fallback: number): number {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : Number(value);
}

/** Prints one JSON line for the harness. */
function report(line: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

/** HMAC-SHA256 of `data` under `key` (its UTF-8 bytes). */
async function hmac(key: string, data: Uint8Array): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, data));
}

/** The `--self-test` input. */
interface SelfTestInput {
  sign: {
    secrets: string[];
    direction: "request" | "response";
    t: number;
    body: string | null;
    id?: string;
  }[];
  verify: {
    secrets: string[];
    direction: "request" | "response";
    nowMs: number;
    body: string | null;
    id?: string;
    header: string | null;
  }[];
  secretHash: string[];
  frames: {
    secret: string;
    sid: string;
    dir: "g" | "e";
    seq: number;
    ack: number;
    json: string;
  }[];
  /** The binary frames to build: MAC'd, or sealed with the sender's direction key. */
  binary?: {
    secret: string;
    sid: string;
    dir: "g" | "e";
    pn: number;
    seq: number;
    ack: number;
    json: string;
    seal: boolean;
  }[];
  /** Binary frames to check as their receiver, on a session sealed or not. */
  binaryOpen?: {
    secret: string;
    sid: string;
    dir: "g" | "e";
    sealed: boolean;
    frameHex: string;
  }[];
  /** The sealed sessions whose two direction keys to derive. */
  sealKeys?: { secret: string; sid: string }[];
}

/** Bytes as lowercase hex. */
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/** The op of a message's JSON, or undefined when it is not an object with a string op. */
function opOf(json: string): string | undefined {
  const value: unknown = JSON.parse(json);
  return typeof value === "object" &&
    value !== null &&
    "op" in value &&
    typeof value.op === "string"
    ? value.op
    : undefined;
}

/** The other side's role. */
function peerOf(dir: "g" | "e"): "g" | "e" {
  return dir === "g" ? "e" : "g";
}

/** The binary half of the self-test: frames built, frames checked, sealed sessions' keys. */
async function binarySelfTest(
  input: SelfTestInput,
): Promise<Record<string, unknown>> {
  const encoder = new TextEncoder();
  const binary = await Promise.all(
    (input.binary ?? []).map(async (vector) => {
      const key = encoder.encode(vector.secret);
      const op = opOf(vector.json);
      if (op === undefined) {
        throw new Error(`not a frame message: ${vector.json}`);
      }
      // The flags follow the op and seq; the payload is the JSON as given.
      const { flags } = binaryFramePayload({ op }, vector.seq, vector.sid);
      const fields = { pn: vector.pn, seq: vector.seq, ack: vector.ack };
      const keying = vector.seal
        ? {
            sid: vector.sid,
            dir: vector.dir,
            cipher: (await sessionCiphers(key, vector.sid, vector.dir)).send,
          }
        : { sid: vector.sid, dir: vector.dir, key };
      return hex(
        await encodeBinaryPayload(
          encoder.encode(vector.json),
          flags,
          fields,
          keying,
        ),
      );
    }),
  );
  const binaryOpen = await Promise.all(
    (input.binaryOpen ?? []).map(async (vector) => {
      const key = encoder.encode(vector.secret);
      const cipher = vector.sealed
        ? (await sessionCiphers(key, vector.sid, peerOf(vector.dir))).receive
        : undefined;
      const decoded = await decodeBinaryFrame(
        Uint8Array.fromHex(vector.frameHex),
        {
          sid: vector.sid,
          dir: vector.dir,
          keys: [key],
          ...(cipher === undefined ? {} : { cipher }),
        },
      );
      return decoded.ok ? `OK ${decoded.frame.json}` : decoded.reason;
    }),
  );
  const sealKeys = await Promise.all(
    (input.sealKeys ?? []).map(async (vector) => {
      const keys = await sessionKeys(encoder.encode(vector.secret), vector.sid);
      return { g: hex(keys.g), e: hex(keys.e) };
    }),
  );
  return input.binary === undefined ? {} : { binary, binaryOpen, sealKeys };
}

/** Answers the self-test from its inputs alone. */
async function selfTest(): Promise<void> {
  const input = JSON.parse(await Bun.stdin.text()) as SelfTestInput;
  const sign = await Promise.all(
    input.sign.map((vector) =>
      signEnvelope(vector.body, {
        secret: vector.secrets,
        direction: vector.direction,
        now: vector.t * 1000,
        ...(vector.id === undefined ? {} : { id: vector.id }),
      }),
    ),
  );
  const verify = await Promise.all(
    input.verify.map(async (vector) => {
      const result = await verifyEnvelope(vector.body, vector.header, {
        secret: vector.secrets,
        direction: vector.direction,
        now: vector.nowMs,
        ...(vector.id === undefined ? {} : { id: vector.id }),
      });
      return result.ok ? "OK" : result.code;
    }),
  );
  const secretHash = await Promise.all(
    input.secretHash.map(async (secret) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(secret),
          ),
        ),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join(""),
    ),
  );
  const frames = await Promise.all(
    input.frames.map(async (vector) => {
      const mac = await hmac(
        vector.secret,
        frameMacInput(
          vector.sid,
          vector.dir,
          String(vector.seq),
          String(vector.ack),
          vector.json,
        ),
      );
      return `BJ1 ${vector.seq} ${vector.ack} ${toBase64Url(mac)} ${vector.json}`;
    }),
  );
  const binary = await binarySelfTest(input);
  process.stdout.write(
    `${JSON.stringify({ sign, verify, secretHash, frames, ...binary })}\n`,
  );
}

/** Waits `ms`, or rejects when `signal` aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("cancelled"));
      },
      { once: true },
    );
  });
}

/** Serves the executor until SIGTERM, then drains and exits. */
function serve(): void {
  const secret = (process.env.EXECUTOR_SECRET ?? "").split(",");
  const executor = createRemoteExecutor({
    secret,
    name: process.env.EXECUTOR_NAME ?? "bun",
    heartbeatMs: integer("EXECUTOR_HEARTBEAT_MS", 5_000),
    maxConcurrency: integer("EXECUTOR_MAX_CONCURRENCY", 64),
    maxBatch: integer("EXECUTOR_MAX_BATCH", 1),
    maxDurationMs: integer("EXECUTOR_MAX_DURATION_MS", 300_000),
    maxBodyBytes: integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576),
    handlers: {
      echo: async (job) => {
        report({
          ran: "echo",
          job: job.id,
          attempt: job.attemptsMade,
          at: Date.now(),
        });
        return job.data;
      },
      progress: async (job) => {
        report({
          ran: "progress",
          job: job.id,
          attempt: job.attemptsMade,
          at: Date.now(),
        });
        await job.updateProgress(50);
        await job.log("half way");
        return { done: true };
      },
      fail: async (job) => {
        report({
          ran: "fail",
          job: job.id,
          attempt: job.attemptsMade,
          at: Date.now(),
        });
        const { message = "failed" } = (job.data ?? {}) as { message?: string };
        throw new Error(message);
      },
      fatal: async (job) => {
        report({
          ran: "fatal",
          job: job.id,
          attempt: job.attemptsMade,
          at: Date.now(),
        });
        throw new UnrecoverableJobError("this job cannot succeed");
      },
      slow: async (job, ctx) => {
        report({
          ran: "slow",
          job: job.id,
          attempt: job.attemptsMade,
          at: Date.now(),
        });
        const { ms = 60_000, everyMs } = (job.data ?? {}) as {
          ms?: number;
          everyMs?: number;
        };
        const end = Date.now() + ms;
        let step = 0;
        while (Date.now() < end) {
          const wait = Math.min(everyMs ?? ms, end - Date.now());
          await sleep(Math.max(0, wait), ctx.signal);
          if (everyMs !== undefined && Date.now() < end) {
            step += 1;
            await job.updateProgress(step);
          }
        }
        return { slept: ms };
      },
    },
  });
  const host = process.env.EXECUTOR_HOST ?? "127.0.0.1";
  const unix = process.env.EXECUTOR_UNIX ?? "";
  const cert = process.env.EXECUTOR_TLS_CERT ?? "";
  const key = process.env.EXECUTOR_TLS_KEY ?? "";
  const server =
    process.env.EXECUTOR_BINDING === "tcp"
      ? serveTcp(executor, {
          ...(unix === ""
            ? { hostname: host, port: integer("EXECUTOR_PORT", 0) }
            : { unix }),
          ...(cert === ""
            ? {}
            : { tls: { cert: Bun.file(cert), key: Bun.file(key) } }),
        })
      : serveHttp(executor, {
          hostname: host,
          port: integer("EXECUTOR_PORT", 0),
          path: process.env.EXECUTOR_PATH ?? "/bun-jobs",
        });
  process.once("SIGTERM", () => {
    void (async () => {
      await executor.drain({
        graceMs: integer("EXECUTOR_DRAIN_GRACE_MS", 30_000),
      });
      await server.stop();
      process.exit(0);
    })();
  });
  report({ listening: `${server.url}`, pid: process.pid });
}

if (process.argv.includes("--self-test")) {
  await selfTest();
} else {
  serve();
}
