/**
 * The TypeScript reference executor under the contract every executor in
 * `executors/<lang>/` keeps, so the conformance checks are proved on it
 * before they judge another language's.
 *
 * - Configured by the `EXECUTOR_*` variables: `SECRET` (a comma list, the
 *   first signing), `NAME`, `HOST`, `PORT`, `PATH`, `HEARTBEAT_MS`,
 *   `MAX_CONCURRENCY`, `MAX_BATCH`, `MAX_DURATION_MS`, `MAX_BODY_BYTES`,
 *   `DRAIN_GRACE_MS`.
 * - Its handlers: `echo`, `progress`, `fail`, `fatal`, `slow`.
 * - It prints `{"listening":…}` once and `{"ran":…}` per job start, and
 *   drains on SIGTERM, then exits.
 * - With `--self-test` it reads the signing and frame inputs on stdin and
 *   prints what it computes (see `executorConformance.ts`).
 */
import process from "node:process";
import { UnrecoverableJobError } from "../../../lib/index";
import {
  createRemoteExecutor,
  signEnvelope,
  verifyEnvelope,
} from "../../../lib/remote/index";
import { frameMacInput, toBase64Url } from "../../../lib/remote/protocol/frame";
import { serveHttp } from "../../../lib/remote/serve/index";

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
  process.stdout.write(
    `${JSON.stringify({ sign, verify, secretHash, frames })}\n`,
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
  const server = serveHttp(executor, {
    hostname: process.env.EXECUTOR_HOST ?? "127.0.0.1",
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
