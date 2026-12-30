/**
 * The black-box conformance checks for a remote executor over the `tcp`
 * binding (TCP, TLS and Unix sockets, in binary frames), run against any
 * executor process the kit can start: the TypeScript reference first
 * (`serveTcp`), then each reference in `executors/<lang>/` whose
 * `executor.json` has a `tcp` member.
 *
 * Most checks speak the session themselves, through {@link RawSession}: a
 * preface, a `hello` built as a test wants it (another key, an old `t`, a
 * reused nonce, a seal asked for), then frames numbered and MAC'd by hand, so
 * every refusal the protocol requires can be provoked. The end-to-end checks
 * run a real `RemoteWorker` over each channel the manifest lists.
 *
 * The executor's side of the contract, beyond the HTTP one: it serves the
 * `tcp` binding with `EXECUTOR_BINDING=tcp` (or its own `tcp.run` command),
 * on `EXECUTOR_UNIX` when set, with TLS when `EXECUTOR_TLS_CERT` and
 * `EXECUTOR_TLS_KEY` name PEM files, and prints
 * `{"listening":"tcp://…"}` (or `tcp+tls://`, `unix://`).
 */

import type { Socket } from "bun";
import type { FrameMessage, FrameOp } from "../../lib/remote/protocol/frame";
import type { InvokeEnvelope } from "../../lib/remote/types";
import type { AeadCipher } from "../../lib/remote/aead";
import type { RemoteInvokeJob } from "../../lib/remote";
import type {
  ExecutorPids,
  ExternalExecutorSpec,
  SpawnedExecutor,
} from "./spawnExecutor";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { expect } from "bun:test";
import { dlopen, FFIType } from "bun:ffi";
import { noopLogger } from "@bunnery/common";
import { BunJobs, MemoryDriver } from "../../lib/index";
import {
  binaryFramePayload,
  decodeBinaryFrame,
  encodeBinaryPayload,
  sessionCiphers,
} from "../../lib/remote/protocol/binary";
import { testNamespace, waitFor } from "../helpers";
import { invoke, job, SECRET, WRONG_SECRET } from "./remoteExecutor";
import {
  hostPidOf,
  namespacePids,
  spawnExternalExecutor,
} from "./spawnExecutor";

// ── The raw session ─────────────────────────────────────────────────────

/** The preface both sides send first: `BJRP/1` CR LF. */
const PREFACE = new TextEncoder().encode("BJRP/1\r\n");
const encoder = new TextEncoder();

/** What reading the next frame found. */
export type Received =
  | { kind: "frame"; bytes: Uint8Array }
  | { kind: "closed" }
  | { kind: "timeout" };

/** A random frame nonce: 16 bytes, base64url without padding. */
export function frameNonce(): string {
  return crypto.getRandomValues(new Uint8Array(16)).toBase64({
    alphabet: "base64url",
    omitPadding: true,
  });
}

/** Where a `tcp://`, `tcp+tls://` or `unix://` URL points. */
function endpointOf(
  url: string,
): { unix: string } | { hostname: string; port: number } {
  const parsed = new URL(url);
  if (parsed.protocol === "unix:") {
    return { unix: decodeURIComponent(parsed.pathname) };
  }
  return {
    hostname: parsed.hostname.replace(/^\[|\]$/g, ""),
    port: Number(parsed.port),
  };
}

/**
 * One connection to an executor, at the byte level: the preface it sends
 * is read and checked, then each read returns one length-prefixed frame,
 * or says the connection closed.
 */
export class RawSession {
  readonly #socket: Socket<undefined>;
  #buffer = new Uint8Array(0);
  #closed = false;
  #wake: (() => void) | undefined;
  /** Whether the executor's first 8 bytes were the preface; undefined until they arrive. */
  prefaceOk: boolean | undefined;

  private constructor(socket: Socket<undefined>) {
    this.#socket = socket;
  }

  /** Connects to a `tcp://` or `unix://` URL. */
  static async dial(url: string): Promise<RawSession> {
    let session: RawSession | undefined;
    const pending: Uint8Array[] = [];
    let ended = false;
    const handlers = {
      data: (_socket: Socket<undefined>, data: Uint8Array) => {
        if (session === undefined) {
          pending.push(new Uint8Array(data));
        } else {
          session.deliver(new Uint8Array(data));
        }
      },
      close: () => {
        ended = true;
        session?.finish();
      },
      end: () => {
        ended = true;
        session?.finish();
      },
      error: () => {
        ended = true;
        session?.finish();
      },
    };
    const endpoint = endpointOf(url);
    const socket =
      "unix" in endpoint
        ? await Bun.connect({ unix: endpoint.unix, socket: handlers })
        : await Bun.connect({ ...endpoint, socket: handlers });
    session = new RawSession(socket);
    for (const chunk of pending) {
      session.deliver(chunk);
    }
    if (ended) {
      session.finish();
    }
    return session;
  }

  /** Adds bytes the socket received. */
  deliver(chunk: Uint8Array): void {
    const next = new Uint8Array(this.#buffer.length + chunk.length);
    next.set(this.#buffer, 0);
    next.set(chunk, this.#buffer.length);
    this.#buffer = next;
    this.#wake?.();
  }

  /** Marks the connection ended by the executor. */
  finish(): void {
    this.#closed = true;
    this.#wake?.();
  }

  /** Writes raw bytes. */
  write(bytes: Uint8Array): void {
    this.#socket.write(bytes);
  }

  /** Writes one frame behind its 4-byte length. */
  writeFrame(frame: Uint8Array): void {
    const out = new Uint8Array(4 + frame.length);
    new DataView(out.buffer).setUint32(0, frame.length);
    out.set(frame, 4);
    this.write(out);
  }

  /** Waits until `ready()` holds, the connection ends, or `ms` pass. */
  async #until(ready: () => boolean, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    while (!ready()) {
      if (this.#closed) {
        return false;
      }
      const left = deadline - Date.now();
      if (left <= 0) {
        return false;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.#wake = undefined;
    }
    return true;
  }

  /** Reads the next frame, after the preface; `closed` when the executor ended the connection. */
  async next(ms = 5_000): Promise<Received> {
    if (this.prefaceOk === undefined) {
      if (!(await this.#until(() => this.#buffer.length >= 8, ms))) {
        return this.#closed ? { kind: "closed" } : { kind: "timeout" };
      }
      this.prefaceOk = PREFACE.every(
        (byte, index) => this.#buffer[index] === byte,
      );
      this.#buffer = this.#buffer.subarray(8);
    }
    const length = (): number =>
      this.#buffer.length < 4
        ? -1
        : new DataView(
            this.#buffer.buffer,
            this.#buffer.byteOffset,
            4,
          ).getUint32(0);
    const whole = (): boolean =>
      length() >= 0 && this.#buffer.length >= 4 + length();
    if (!(await this.#until(whole, ms))) {
      return this.#closed && !whole()
        ? { kind: "closed" }
        : { kind: "timeout" };
    }
    const size = length();
    const bytes = this.#buffer.slice(4, 4 + size);
    this.#buffer = this.#buffer.subarray(4 + size);
    return { kind: "frame", bytes };
  }

  /** Whether the executor has closed its side. */
  get closed(): boolean {
    return this.#closed && this.#buffer.length === 0;
  }

  /** Ends the connection. */
  close(): void {
    this.#socket.end();
  }
}

/** A `hello` as a check wants it. */
export interface HelloOptions {
  /** The key it is MAC'd with. Default the context's secret. */
  key?: string;
  /** Its `t`, in Unix seconds. Default now. */
  t?: number;
  /** Its nonce. Default a fresh one. */
  nonce?: string;
  /** Its `protocols`. Default `[1]`. */
  protocols?: number[];
  /** Ask for sealing. */
  seal?: boolean;
  /** Its `want`. Default `{ ackDelayMs: 50 }`. */
  want?: Record<string, number>;
}

/** An open session: the welcome read, frames sent and read under its id. */
export interface OpenSession {
  /** The connection. */
  raw: RawSession;
  /** The executor's `welcome`. */
  welcome: FrameMessage;
  /** The session id: the two nonces. */
  sid: string;
  /** Sends a message: sequenced unless it is an `ack`; `pn`, `seq` and `dir` may be forced. */
  send: <TMessage extends FrameOp>(
    message: TMessage,
    force?: {
      pn?: number;
      seq?: number;
      ack?: number;
      dir?: "g" | "e";
      unsealed?: boolean;
    },
  ) => Promise<void>;
  /** The next message the executor sends, opened and checked; `closed` when it ends the connection. */
  recv: (ms?: number) => Promise<FrameMessage | "closed" | "timeout">;
  /** Reads until a message `match` accepts, skipping heartbeats and bare acks; fails after `ms`. */
  expectMessage: (
    match: (message: FrameMessage) => boolean,
    ms?: number,
  ) => Promise<FrameMessage>;
  /** Reads until the executor closes; the `close` message's code, when it sent one. */
  expectClose: (ms?: number) => Promise<string | undefined>;
  /** The last `seq` received from the executor, and its last `ack` of ours. */
  readonly counters: { received: number; acked: number; lastHeaderAck: number };
}

/** A string member of a message, or undefined. */
export function field(message: FrameMessage, name: string): string | undefined {
  const value = message[name];
  return typeof value === "string" ? value : undefined;
}

/** Builds one frame. */
async function frameOf(
  json: string,
  op: string,
  header: { pn: number; seq: number; ack: number },
  keying: { sid: string; dir: "g" | "e"; key: Uint8Array; cipher?: AeadCipher },
): Promise<Uint8Array> {
  const { flags } = binaryFramePayload({ op }, header.seq, keying.sid);
  return encodeBinaryPayload(
    encoder.encode(json),
    flags,
    header,
    keying.cipher === undefined
      ? { sid: keying.sid, dir: keying.dir, key: keying.key }
      : { sid: keying.sid, dir: keying.dir, cipher: keying.cipher },
  );
}

/** The `hello` frame alone, for a check that sends it raw. */
export async function helloFrame(
  secret: string,
  options: HelloOptions = {},
): Promise<{ frame: Uint8Array; nonce: string }> {
  const nonce = options.nonce ?? frameNonce();
  const now = Date.now();
  const hello = {
    op: "hello",
    v: 1,
    protocols: options.protocols ?? [1],
    role: "gateway",
    nonce,
    t: options.t ?? Math.floor(now / 1000),
    worker: { id: "worker-1", key: "svc.q" },
    want: options.want ?? { ackDelayMs: 50 },
    ...(options.seal === true ? { seal: true } : {}),
    at: now,
  };
  const frame = await frameOf(
    JSON.stringify(hello),
    "hello",
    { pn: 0, seq: 0, ack: 0 },
    { sid: "-", dir: "g", key: encoder.encode(options.key ?? secret) },
  );
  return { frame, nonce };
}

/**
 * Dials `url`, sends the preface and a `hello`, and reads the `welcome`,
 * which must verify under the hello's nonce with `verifyKey` (default the
 * hello's key). Throws when the executor answers anything else.
 */
export async function openSession(
  url: string,
  secret: string,
  options: HelloOptions & { verifyKey?: string } = {},
): Promise<OpenSession> {
  const raw = await RawSession.dial(url);
  const keyText = options.key ?? secret;
  const key = encoder.encode(keyText);
  raw.write(PREFACE);
  const hello = await helloFrame(secret, options);
  raw.writeFrame(hello.frame);
  const first = await raw.next(10_000);
  expect(raw.prefaceOk, "the executor's first 8 bytes are BJRP/1 CR LF").toBe(
    true,
  );
  if (first.kind !== "frame") {
    throw new Error(
      `the executor sent no welcome: the connection ${first.kind}`,
    );
  }
  const opened = await decodeBinaryFrame(first.bytes, {
    sid: hello.nonce,
    dir: "e",
    keys: [encoder.encode(options.verifyKey ?? keyText)],
  });
  if (!opened.ok) {
    throw new Error(
      `the welcome does not verify: ${opened.reason} (${opened.detail})`,
    );
  }
  const welcome = opened.frame.message;
  expect(welcome.op).toBe("welcome");
  const own = field(welcome, "nonce") ?? "";
  const sid = `${hello.nonce}.${own}`;
  const sealed = welcome.seal === true;
  const ciphers = sealed ? await sessionCiphers(key, sid, "g") : undefined;
  let pn = 1;
  let sent = 0;
  const counters = { received: 0, acked: 0, lastHeaderAck: 0 };
  let peerPn = opened.frame.pn;
  const send: OpenSession["send"] = async (message, force = {}) => {
    const sequenced = message.op !== "ack";
    if (sequenced && force.seq === undefined) {
      sent += 1;
    }
    const header = {
      pn: force.pn ?? pn,
      seq: force.seq ?? (sequenced ? sent : 0),
      ack: force.ack ?? counters.received,
    };
    pn = Math.max(pn, header.pn) + 1;
    raw.writeFrame(
      await frameOf(JSON.stringify(message), message.op, header, {
        sid,
        dir: force.dir ?? "g",
        key,
        ...(ciphers === undefined || force.unsealed === true
          ? {}
          : { cipher: ciphers.send }),
      }),
    );
  };
  const recv: OpenSession["recv"] = async (ms = 5_000) => {
    const next = await raw.next(ms);
    if (next.kind !== "frame") {
      return next.kind;
    }
    const decoded = await decodeBinaryFrame(next.bytes, {
      sid,
      dir: "e",
      keys: [encoder.encode(options.verifyKey ?? keyText)],
      ...(ciphers === undefined ? {} : { cipher: ciphers.receive }),
    });
    if (!decoded.ok) {
      throw new Error(
        `the executor sent a frame that does not verify: ${decoded.reason} (${decoded.detail})`,
      );
    }
    const { frame } = decoded;
    expect(frame.pn, "the executor's pn goes up by one").toBe(peerPn + 1);
    peerPn = frame.pn;
    if (frame.seq !== 0) {
      expect(
        frame.seq,
        "the executor numbers its frames from 1, in order",
      ).toBe(counters.received + 1);
      counters.received = frame.seq;
    }
    expect(frame.ack, "an ack never goes back").toBeGreaterThanOrEqual(
      counters.lastHeaderAck,
    );
    counters.lastHeaderAck = frame.ack;
    return frame.message;
  };
  const expectMessage: OpenSession["expectMessage"] = async (
    match,
    ms = 10_000,
  ) => {
    const deadline = Date.now() + ms;
    const seen: string[] = [];
    while (Date.now() < deadline) {
      const message = await recv(Math.max(1, deadline - Date.now()));
      if (message === "closed" || message === "timeout") {
        throw new Error(
          `the expected message never came (${message}); seen: ${seen.join(", ") || "nothing"}`,
        );
      }
      if (match(message)) {
        return message;
      }
      seen.push(JSON.stringify(message).slice(0, 200));
    }
    throw new Error(
      `the expected message never came; seen: ${seen.join(", ")}`,
    );
  };
  const expectClose: OpenSession["expectClose"] = async (ms = 10_000) => {
    const deadline = Date.now() + ms;
    let code: string | undefined;
    while (Date.now() < deadline) {
      const message = await recv(Math.max(1, deadline - Date.now()));
      if (message === "closed") {
        return code;
      }
      if (message === "timeout") {
        break;
      }
      if (message.op === "close") {
        code = field(message, "code");
      }
    }
    throw new Error("the executor did not close the connection");
  };
  return {
    raw,
    welcome,
    sid,
    send,
    recv,
    expectMessage,
    expectClose,
    counters,
  };
}

/**
 * Sends the preface and `hello` raw and expects it refused: the connection
 * closed with no `welcome`, how the tcp binding refuses a `hello`.
 *
 * `code` is for a `hello` the executor can verify (its MAC holds): the
 * executor SHOULD then answer first with a refusal in the welcome's place, a
 * `close` naming `code`, MAC'd with the hello's nonce under the key that
 * verified it, so the refusal is accepted when it is exactly that. Closing
 * with no frame stays conformant. Without `code` (a `hello` whose MAC does
 * not verify) no frame at all is allowed: the executor MUST NOT sign
 * anything for a stranger.
 */
async function expectRefusedHello(
  url: string,
  secret: string,
  hello: HelloOptions,
  code?: string,
): Promise<void> {
  const raw = await RawSession.dial(url);
  raw.write(PREFACE);
  const sent = await helloFrame(secret, hello);
  raw.writeFrame(sent.frame);
  let answer = await raw.next(10_000);
  if (answer.kind === "frame" && code !== undefined) {
    const refusal = await decodeBinaryFrame(answer.bytes, {
      sid: sent.nonce,
      dir: "e",
      keys: [encoder.encode(hello.key ?? secret)],
    });
    expect(
      refusal.ok,
      "a frame in the welcome's place is a refusal MAC'd with the hello's nonce",
    ).toBe(true);
    if (refusal.ok) {
      expect(
        [refusal.frame.message.op, refusal.frame.message.code],
        `the refusal is a close naming ${code}`,
      ).toEqual(["close", code]);
    }
    answer = await raw.next(10_000);
  }
  expect(answer.kind, "the hello is refused by closing, with no welcome").toBe(
    "closed",
  );
}

// ── What a check sees ───────────────────────────────────────────────────

/** Everything a tcp check may use. */
export interface TcpCheckContext {
  /** The executor's label. */
  readonly label: string;
  /** Its `tcp://` URL, on loopback. */
  readonly url: string;
  /** The secret it was started with. */
  readonly secret: string;
  /** The process. */
  readonly executor: SpawnedExecutor;
  /** Whether it seals (the manifest's `tcp.seal`). */
  readonly seal: boolean;
  /** The channels it serves besides loopback `tcp`: `unix`, `tcp+tls`. */
  readonly channels: ReadonlySet<string>;
  /** A directory for sockets and certificates, removed after the run. */
  readonly dir: string;
  /** Whether it runs in a container, where its pid is the container's namespace's. */
  readonly inContainer: boolean;
  /**
   * The pids of one of its instances, for a signal the host sends to one of
   * its threads: its own (the one it names) and the host's, which in a
   * container is mapped from its own (`hostPidOf`); `undefined` when the
   * mapping cannot be made.
   */
  hostPid: (spawned: SpawnedExecutor) => Promise<ExecutorPids | undefined>;
  /** Another instance with these variables added, killed after the run. */
  spawn: (env?: Record<string, string>) => Promise<SpawnedExecutor>;
}

/** One tcp check. */
export interface TcpCheck {
  /** A stable id, `tcp.<name>` or `tcp-e2e.<name>`. */
  readonly id: string;
  /** The channel it needs besides loopback tcp; skipped without it. */
  readonly channel?: "unix" | "tcp+tls";
  /** Its time limit. Default 15 s. */
  readonly timeoutMs?: number;
  /** Runs it. */
  run: (ctx: TcpCheckContext) => Promise<void>;
}

/** Data that does not survive a careless JSON round trip. */
const AWKWARD = {
  text: 'naïve ☃ \u{1F600} "quoted" \\ back',
  nested: { list: [1, [2, { three: null }]], empty: {} },
  big: 1_234_567_890_123,
  negative: -0.5,
};

/** A job for one check, unique per call. */
function fresh(overrides: Partial<RemoteInvokeJob> = {}): RemoteInvokeJob {
  return job({ data: null, ...overrides });
}

/** An invoke of `jobs`, as a session carries it. */
function invokeMessage(jobs: RemoteInvokeJob[]): InvokeEnvelope {
  return invoke(jobs);
}

/** Whether `message` is an outcome (`result`, `fail`, `rejected`) for `jobId`. */
function outcomeFor(jobId: string): (message: FrameMessage) => boolean {
  return (message) =>
    (message.op === "result" ||
      message.op === "fail" ||
      message.op === "rejected") &&
    message.job === jobId;
}

/** Runs one job over a fresh session and returns its outcome. */
async function runOver(
  ctx: TcpCheckContext,
  one: RemoteInvokeJob,
): Promise<FrameMessage> {
  const session = await openSession(ctx.url, ctx.secret);
  try {
    await session.send(invokeMessage([one]));
    return await session.expectMessage(outcomeFor(one.id), 20_000);
  } finally {
    session.raw.close();
  }
}

/** How many times the process reported starting `jobId`. */
function runsOf(executor: SpawnedExecutor, jobId: string): number {
  return executor.ran.filter((entry) => entry.job === jobId).length;
}

/** A self-signed certificate for `127.0.0.1`, made with openssl. */
function certificate(dir: string): { cert: string; key: string } | undefined {
  const cert = join(dir, "executor.pem");
  const key = join(dir, "executor.key");
  const made = Bun.spawnSync(
    [
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=executor.test",
      "-addext",
      "subjectAltName=DNS:executor.test,IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdout: "ignore", stderr: "ignore" },
  );
  return made.exitCode === 0 ? { cert, key } : undefined;
}

/** A worker on `target`, its probes off; closed by the returned function. */
function remoteJobs(
  target: { url: string; tls?: { ca: string; serverName: string } },
  secret: string,
): { jobs: BunJobs; close: () => Promise<void> } {
  const jobs = new BunJobs({
    namespace: testNamespace("rtcp"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  const worker = jobs.remoteWorker(
    "media",
    {
      ...target,
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
    },
    { pollInterval: 5, maxBlock: 10, concurrency: 4 },
  );
  void worker.run();
  return {
    jobs,
    close: async () => {
      await worker.close({ force: true });
      await jobs.close({ timeout: 100 });
    },
  };
}

/** Adds a job and waits for it to reach `state`; its record. */
async function settles(
  jobs: BunJobs,
  name: string,
  data: unknown,
  state: "completed" | "dead",
  attempts = 1,
) {
  const added = await jobs.queue("media").add(name, data, { attempts });
  await waitFor(
    async () => (await jobs.queue("media").getJob(added.id))?.state === state,
    {
      timeout: 15_000,
      message: async () =>
        `job never reached ${state}: ${JSON.stringify(await jobs.queue("media").getJob(added.id))}`,
    },
  );
  const record = await jobs.queue("media").getJob(added.id);
  if (record === null || record === undefined) {
    throw new Error("the job vanished");
  }
  return record;
}

/** A real worker over `url` completes echo, retries fail, and ends fatal. */
async function endToEnd(
  target: { url: string; tls?: { ca: string; serverName: string } },
  secret: string,
): Promise<void> {
  const { jobs, close } = remoteJobs(target, secret);
  try {
    const echoed = await settles(jobs, "echo", AWKWARD, "completed");
    expect(echoed.returnValue).toEqual(AWKWARD);
    const progressed = await settles(jobs, "progress", {}, "completed");
    expect(progressed.returnValue).toEqual({ done: true });
    expect(progressed.progress).toBe(50);
    const failed = await settles(
      jobs,
      "fail",
      { message: "no such image" },
      "dead",
      2,
    );
    expect(failed.attemptsMade).toBe(2);
    expect(failed.failedReason).toMatchObject({ message: "no such image" });
    const fatal = await settles(jobs, "fatal", {}, "dead", 3);
    expect(fatal.attemptsMade).toBe(1);
  } finally {
    await close();
  }
}

// ── The checks ──────────────────────────────────────────────────────────

/** This machine's first IPv4 address that is not loopback, when it has one. */
function lanAddress(): string | undefined {
  return Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
}

/** Another instance listening on every address, and its URL by the LAN address; undefined without one. */
async function onLan(
  ctx: TcpCheckContext,
): Promise<{ url: string; executor: SpawnedExecutor } | undefined> {
  const lan = lanAddress();
  if (lan === undefined) {
    console.log(
      `SKIP ${ctx.label}: this machine has no IPv4 address but loopback`,
    );
    return undefined;
  }
  const executor = await ctx.spawn({ EXECUTOR_HOST: "0.0.0.0" });
  const url = new URL(executor.url);
  url.hostname = lan;
  return { url: url.href.replace(/\/$/, ""), executor };
}

/**
 * Sends `signal` to one thread of a process (libc's `tgkill`, Linux only),
 * where `process.kill` lets the kernel pick the thread.
 */
function signalThread(pid: number, tid: number, signal: number): number {
  const libc = dlopen("libc.so.6", {
    tgkill: {
      args: [FFIType.i32, FFIType.i32, FFIType.i32],
      returns: FFIType.i32,
    },
  });
  try {
    return libc.symbols.tgkill(pid, tid, signal);
  } finally {
    libc.close();
  }
}

/** SIGTERM's bit in a `/proc` signal mask. */
const SIGTERM_BIT = 1n << 14n;

/**
 * A process's threads but its first that do not block SIGTERM, newest
 * first: the ones the kernel may hand the process's SIGTERM to. Empty where
 * `/proc` cannot say.
 */
function otherThreads(pid: number): number[] {
  try {
    return readdirSync(`/proc/${pid}/task`)
      .map(Number)
      .filter((tid) => {
        if (tid === pid) {
          return false;
        }
        const status = readFileSync(`/proc/${pid}/task/${tid}/status`, "utf8");
        const blocked = /^SigBlk:\s*([\da-f]+)$/m.exec(status)?.[1];
        return (
          blocked !== undefined && (BigInt(`0x${blocked}`) & SIGTERM_BIT) === 0n
        );
      })
      .sort((a, b) => b - a);
  } catch {
    return [];
  }
}

/** Numbers the Unix sockets of this process's checks. */
let socketSeq = 0;

const CHECKS: TcpCheck[] = [
  {
    id: "tcp.welcome",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      const { welcome } = session;
      expect(welcome).toMatchObject({ v: 1, protocol: 1, role: "executor" });
      expect(field(welcome, "nonce")).toMatch(/^[\w-]{22}$/);
      expect(welcome.names).toEqual(
        expect.arrayContaining(["echo", "progress", "fail", "fatal", "slow"]),
      );
      expect(welcome.capacity).toMatchObject({ accepting: true });
      expect(typeof welcome.maxMessageBytes).toBe("number");
      expect(typeof welcome.now).toBe("number");
      expect(welcome.seal === true).toBe(false);
      session.raw.close();
    },
  },
  {
    id: "tcp.preface",
    run: async (ctx) => {
      const raw = await RawSession.dial(ctx.url);
      raw.write(encoder.encode("BJRP/2\r\n"));
      raw.writeFrame((await helloFrame(ctx.secret)).frame);
      expect(
        (await raw.next(10_000)).kind,
        "a wrong preface closes the connection",
      ).toBe("closed");
    },
  },
  {
    id: "tcp.hello-mac",
    run: (ctx) =>
      expectRefusedHello(ctx.url, ctx.secret, { key: WRONG_SECRET }),
  },
  {
    id: "tcp.hello-timestamp",
    run: async (ctx) => {
      const now = Math.floor(Date.now() / 1000);
      for (const t of [now - 301, now + 301]) {
        await expectRefusedHello(
          ctx.url,
          ctx.secret,
          { t },
          "SIGNATURE_TIMESTAMP",
        );
      }
    },
  },
  {
    id: "tcp.hello-replay",
    run: async (ctx) => {
      const nonce = frameNonce();
      const first = await openSession(ctx.url, ctx.secret, { nonce });
      first.raw.close();
      await expectRefusedHello(ctx.url, ctx.secret, { nonce }, "REPLAYED");
    },
  },
  {
    id: "tcp.hello-protocol",
    run: (ctx) =>
      expectRefusedHello(
        ctx.url,
        ctx.secret,
        { protocols: [2] },
        "UNSUPPORTED_PROTOCOL",
      ),
  },
  {
    id: "tcp.length",
    run: async (ctx) => {
      for (const length of [0xff_ff_ff_ff, 8]) {
        const raw = await RawSession.dial(ctx.url);
        raw.write(PREFACE);
        const prefix = new Uint8Array(4);
        new DataView(prefix.buffer).setUint32(0, length);
        raw.write(prefix);
        raw.write(new Uint8Array(8));
        expect(
          (await raw.next(10_000)).kind,
          `a length of ${length} closes the connection`,
        ).toBe("closed");
      }
    },
  },
  {
    id: "tcp.rotation",
    run: async (ctx) => {
      const fresh = "fresh-secret-0123456789abcdefghijklmn";
      const rotated = await ctx.spawn({
        EXECUTOR_SECRET: `${fresh},${ctx.secret}`,
      });
      // A worker still on the old key: the welcome is MAC'd with the key that verified its hello.
      const session = await openSession(rotated.url, ctx.secret);
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      await session.expectMessage((message) => message.op === "pong");
      session.raw.close();
      // And not with the first key: a reader on the first key alone cannot open it.
      let failed = false;
      try {
        (
          await openSession(rotated.url, ctx.secret, { verifyKey: fresh })
        ).raw.close();
      } catch {
        failed = true;
      }
      expect(failed, "the welcome is not MAC'd with the first key").toBe(true);
    },
  },
  {
    id: "tcp.seal",
    run: async (ctx) => {
      if (!ctx.seal) {
        // It cannot seal, so it must refuse a session that asks for it.
        await expectRefusedHello(ctx.url, ctx.secret, { seal: true });
        return;
      }
      const session = await openSession(ctx.url, ctx.secret, { seal: true });
      expect(session.welcome.seal).toBe(true);
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      await session.expectMessage((message) => message.op === "pong");
      // A frame that is not sealed, on a sealed session, ends it.
      await session.send(
        { op: "ping", id: "p-2", at: Date.now() },
        { unsealed: true },
      );
      await session.expectClose();
    },
  },
  {
    id: "tcp.ping",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      const pong = await session.expectMessage(
        (message) => message.op === "pong",
      );
      expect(pong).toMatchObject({ id: "p-1", capacity: { accepting: true } });
      expect(
        session.counters.lastHeaderAck,
        "the pong acknowledges the ping",
      ).toBe(1);
      session.raw.close();
    },
  },
  {
    id: "tcp.bare-ack",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      // A cancel of nothing is answered with nothing: the delivery is acknowledged by a bare ack.
      await session.send({
        op: "cancel",
        jobs: [{ queue: { ns: "ns", queue: "q" }, job: "nobody", attempt: 1 }],
        reason: "cancelled",
        at: Date.now(),
      });
      const ack = await session.expectMessage(
        (message) => message.op === "ack",
        3_000,
      );
      expect(ack.op).toBe("ack");
      expect(session.counters.lastHeaderAck).toBe(1);
      session.raw.close();
    },
  },
  {
    id: "tcp.duplicate",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      // The same seq again, under a new pn: a duplicate, dropped without error.
      await session.send(
        { op: "ping", id: "p-dup", at: Date.now() },
        { seq: 1 },
      );
      await session.send({ op: "ping", id: "p-2", at: Date.now() }, { seq: 2 });
      const pongs: string[] = [];
      while (pongs.length < 2) {
        const pong = await session.expectMessage(
          (message) => message.op === "pong",
        );
        pongs.push(field(pong, "id") ?? "");
      }
      expect(pongs).toEqual(["p-1", "p-2"]);
      session.raw.close();
    },
  },
  {
    id: "tcp.seq-gap",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      await session.send({ op: "ping", id: "p-1", at: Date.now() }, { seq: 2 });
      expect(await session.expectClose()).toBe("SEQUENCE_GAP");
    },
  },
  {
    id: "tcp.pn-replay",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      await session.expectMessage((message) => message.op === "pong");
      // A packet number already used: sent again by someone else.
      await session.send({ op: "ping", id: "p-2", at: Date.now() }, { pn: 1 });
      expect(await session.expectClose()).toBe("VALIDATION");
    },
  },
  {
    id: "tcp.reflected",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      // MAC'd as the executor's own frame: it must not verify as the gateway's.
      await session.send(
        { op: "ping", id: "p-1", at: Date.now() },
        { dir: "e" },
      );
      expect(await session.expectClose()).toBe("SIGNATURE_INVALID");
    },
  },
  {
    id: "tcp.unsupported-op",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      // A message the protocol defines, but only for the other side to send.
      await session.send({
        op: "pong",
        id: "p-0",
        capacity: { inFlight: 0, max: 1, accepting: true },
        at: Date.now(),
      });
      const problem = await session.expectMessage(
        (message) => message.op === "problem",
      );
      expect(problem).toMatchObject({
        fatal: false,
        problem: { code: "UNSUPPORTED_OP" },
      });
      // The session goes on.
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      await session.expectMessage((message) => message.op === "pong");
      session.raw.close();
    },
  },
  {
    id: "tcp.heartbeat",
    run: async (ctx) => {
      const quick = await ctx.spawn({ EXECUTOR_HEARTBEAT_MS: "1000" });
      const session = await openSession(quick.url, ctx.secret, {
        want: { ackDelayMs: 50, keepaliveMs: 1_000 },
      });
      const beat = await session.expectMessage(
        (message) => message.op === "heartbeat",
        3_000,
      );
      expect(beat).toMatchObject({
        running: [],
        capacity: { accepting: true },
      });
      session.raw.close();
    },
  },
  {
    id: "tcp.invoke",
    timeoutMs: 30_000,
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      const echo = fresh({ name: "echo", data: AWKWARD });
      await session.send(invokeMessage([echo]));
      const accepted = await session.expectMessage(
        (message) => message.op === "accepted" && message.job === echo.id,
      );
      expect(accepted).toMatchObject({ attempt: 1, fence: echo.fence });
      const result = await session.expectMessage(outcomeFor(echo.id));
      expect(result).toMatchObject({
        op: "result",
        status: "completed",
        result: AWKWARD,
        fence: echo.fence,
      });
      const progress = fresh({ name: "progress" });
      await session.send(invokeMessage([progress]));
      const value = await session.expectMessage(
        (message) => message.op === "progress" && message.job === progress.id,
      );
      expect(value).toMatchObject({ progress: 50, pseq: 1 });
      const line = await session.expectMessage(
        (message) => message.op === "log" && message.job === progress.id,
      );
      expect(line).toMatchObject({ message: "half way" });
      expect(
        await session.expectMessage(outcomeFor(progress.id)),
      ).toMatchObject({
        op: "result",
        result: { done: true },
        progress: 50,
      });
      for (const [name, status] of [
        ["fail", "failed"],
        ["fatal", "failed-fatal"],
        ["no-such-handler", "handler-not-found"],
      ] as const) {
        const one = fresh({ name, data: { message: "no such image" } });
        await session.send(invokeMessage([one]));
        expect(await session.expectMessage(outcomeFor(one.id))).toMatchObject({
          op: "fail",
          status,
        });
      }
      session.raw.close();
    },
  },
  {
    id: "tcp.batch",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      const first = fresh();
      const second = fresh();
      await session.send(invokeMessage([first, second]));
      // The two outcomes come in either order: the first may finish before the second is refused.
      const outcomes = new Map<string, FrameMessage>();
      while (outcomes.size < 2) {
        const outcome = await session.expectMessage(
          (message) =>
            outcomeFor(first.id)(message) || outcomeFor(second.id)(message),
        );
        outcomes.set(field(outcome, "job") ?? "", outcome);
      }
      expect(outcomes.get(second.id)).toMatchObject({
        op: "rejected",
        code: "BUSY",
      });
      expect(outcomes.get(first.id)).toMatchObject({ op: "result" });
      session.raw.close();
    },
  },
  {
    id: "tcp.idempotency",
    run: async (ctx) => {
      const one = fresh({ data: { n: 1 } });
      const before = await runOver(ctx, one);
      expect(before).toMatchObject({ op: "result", result: { n: 1 } });
      // Delivered again on another session: answered from the record, not run.
      const again = await runOver(ctx, { ...one, delivery: 2 });
      expect(again).toMatchObject({ op: "result", result: { n: 1 } });
      expect(runsOf(ctx.executor, one.id)).toBe(1);
    },
  },
  {
    id: "tcp.fencing",
    run: async (ctx) => {
      const newer = fresh({ fence: `token-b:${Date.now()}` });
      expect(await runOver(ctx, newer)).toMatchObject({ op: "result" });
      const older = {
        ...newer,
        attempt: 2,
        idempotencyKey: `${newer.idempotencyKey}:older`,
        fence: `token-a:${Date.now() - 60_000}`,
      };
      expect(await runOver(ctx, older)).toMatchObject({
        op: "rejected",
        code: "STALE_FENCE",
      });
    },
  },
  {
    id: "tcp.status",
    run: async (ctx) => {
      const done = fresh({ data: { n: 2 } });
      await runOver(ctx, done);
      const session = await openSession(ctx.url, ctx.secret);
      await session.send({
        op: "status",
        jobs: [
          { queue: { ns: "ns", queue: "q" }, job: done.id, attempt: 1 },
          { queue: { ns: "ns", queue: "q" }, job: "never-seen", attempt: 1 },
        ],
        at: Date.now(),
      });
      const answer = await session.expectMessage(
        (message) => message.op === "status-result",
      );
      expect(answer.jobs).toMatchObject([
        {
          job: done.id,
          state: "done",
          outcome: { op: "result", result: { n: 2 } },
        },
        { job: "never-seen", state: "unknown" },
      ]);
      session.raw.close();
    },
  },
  {
    id: "tcp.cancel",
    timeoutMs: 20_000,
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      const slow = fresh({ name: "slow", data: { ms: 60_000 } });
      await session.send(invokeMessage([slow]));
      await session.expectMessage(
        (message) => message.op === "accepted" && message.job === slow.id,
      );
      await session.send({
        op: "cancel",
        jobs: [{ queue: { ns: "ns", queue: "q" }, job: slow.id, attempt: 1 }],
        reason: "cancelled",
        at: Date.now(),
      });
      expect(
        await session.expectMessage(outcomeFor(slow.id), 10_000),
      ).toMatchObject({ op: "fail" });
      session.raw.close();
    },
  },
  {
    id: "tcp.health-and-canary",
    run: async (ctx) => {
      const session = await openSession(ctx.url, ctx.secret);
      await session.send({ op: "health", id: "h-1", at: Date.now() });
      expect(
        await session.expectMessage(
          (message) => message.op === "health-result",
        ),
      ).toMatchObject({
        id: "h-1",
        ok: true,
      });
      const canary = fresh({
        name: "bun-jobs:canary",
        data: { nonce: "n-1", steps: 2, stepMs: 10 },
      });
      await session.send(invokeMessage([canary]));
      const values: unknown[] = [];
      const outcome = await session.expectMessage((message) => {
        if (message.op === "progress" && message.job === canary.id) {
          values.push(message.progress);
        }
        return outcomeFor(canary.id)(message);
      });
      expect(values).toEqual([50, 100]);
      expect(outcome).toMatchObject({
        op: "result",
        result: { nonce: "n-1", checks: [] },
      });
      session.raw.close();
    },
  },
  {
    id: "tcp.drain-any-thread",
    timeoutMs: 30_000,
    run: async (ctx) => {
      if (process.platform !== "linux") {
        console.log(
          `SKIP ${ctx.label}: a thread is signalled through Linux's /proc and tgkill only`,
        );
        return;
      }
      const draining = await ctx.spawn({ EXECUTOR_DRAIN_GRACE_MS: "2000" });
      const session = await openSession(draining.url, ctx.secret);
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      await session.expectMessage((message) => message.op === "pong");
      // In a container its pid is the container's: the host signals it by
      // the host's pid of the same process.
      const pids = await ctx.hostPid(draining);
      if (pids === undefined) {
        console.log(
          `SKIP ${ctx.label}: its process could not be found on the host (docker inspect or /proc could not say)`,
        );
        session.raw.close();
        return;
      }
      // A wrong mapping fails here, rather than skipping as one thread below:
      // the process is the executor (its pid in its own namespace is the one
      // it named), and in a nested namespace exactly when it is in a container.
      const pid = pids.host;
      const namespaces = namespacePids(pid);
      expect(
        { pid: namespaces.at(-1), nested: namespaces.length > 1 },
        "the host pid is the executor's own",
      ).toEqual({ pid: pids.own, nested: ctx.inContainer });
      const [tid] = otherThreads(pid);
      if (tid === undefined) {
        console.log(
          `SKIP ${ctx.label}: one thread, which every signal reaches`,
        );
        session.raw.close();
        return;
      }
      // SIGTERM to a thread that is not the first: the process drains all the same.
      expect(signalThread(pid, tid, 15), "tgkill").toBe(0);
      const close = await session.expectMessage(
        (message) => message.op === "close",
        5_000,
      );
      expect(close).toMatchObject({ code: "DRAINING", drain: true });
      expect(await draining.exited).toBe(0);
    },
  },
  {
    id: "tcp.drain",
    timeoutMs: 30_000,
    run: async (ctx) => {
      const draining = await ctx.spawn({ EXECUTOR_DRAIN_GRACE_MS: "10000" });
      const session = await openSession(draining.url, ctx.secret);
      // Long enough that the SIGTERM, through `docker kill` too, lands while it runs.
      const slow = fresh({ name: "slow", data: { ms: 3_000 } });
      await session.send(invokeMessage([slow]));
      await session.expectMessage(
        (message) => message.op === "accepted" && message.job === slow.id,
      );
      await draining.stop();
      // An outcome that comes before the close is kept, not skipped.
      const outcomes = new Map<string, FrameMessage>();
      const close = await session.expectMessage((message) => {
        if (outcomeFor(slow.id)(message)) {
          outcomes.set(slow.id, message);
        }
        return message.op === "close";
      });
      expect(close).toMatchObject({ code: "DRAINING", drain: true });
      const late = fresh();
      await session.send(invokeMessage([late]));
      // Either may come first: the running job's result, or the late job's refusal.
      while (outcomes.size < 2) {
        const outcome = await session.expectMessage(
          (message) =>
            outcomeFor(late.id)(message) || outcomeFor(slow.id)(message),
        );
        outcomes.set(field(outcome, "job") ?? "", outcome);
      }
      expect(outcomes.get(late.id)).toMatchObject({
        op: "rejected",
        code: "DRAINING",
      });
      expect(outcomes.get(slow.id)).toMatchObject({ op: "result" });
      expect(await draining.exited).toBe(0);
    },
  },
  {
    id: "tcp-e2e.tcp",
    timeoutMs: 60_000,
    run: (ctx) => endToEnd({ url: ctx.url }, ctx.secret),
  },
  {
    id: "tcp-e2e.wrong-secret",
    timeoutMs: 20_000,
    run: async (ctx) => {
      const { jobs, close } = remoteJobs({ url: ctx.url }, WRONG_SECRET);
      try {
        const added = await jobs.queue("media").add("echo", { n: 1 });
        await Bun.sleep(1_500);
        expect((await jobs.queue("media").getJob(added.id))?.state).not.toBe(
          "completed",
        );
        expect(runsOf(ctx.executor, added.id)).toBe(0);
      } finally {
        await close();
      }
    },
  },
  {
    id: "tcp.lan-seals",
    run: async (ctx) => {
      const lan = await onLan(ctx);
      if (lan === undefined) {
        return;
      }
      if (!ctx.seal) {
        // It cannot seal, so a plain session from another address is closed.
        await expectRefusedHello(lan.url, ctx.secret, {});
        return;
      }
      // Not asked to seal, it seals anyway: nothing else hides the frames.
      const session = await openSession(lan.url, ctx.secret);
      expect(
        session.welcome.seal,
        "a plain session from another address is sealed",
      ).toBe(true);
      await session.send({ op: "ping", id: "p-1", at: Date.now() });
      await session.expectMessage((message) => message.op === "pong");
      session.raw.close();
    },
  },
  {
    id: "tcp-e2e.lan",
    timeoutMs: 60_000,
    run: async (ctx) => {
      const lan = await onLan(ctx);
      if (lan === undefined) {
        return;
      }
      if (ctx.seal) {
        await endToEnd({ url: lan.url }, ctx.secret);
        return;
      }
      // The worker asks for sealing, which it cannot give: nothing runs.
      const { jobs, close } = remoteJobs({ url: lan.url }, ctx.secret);
      try {
        const added = await jobs.queue("media").add("echo", { n: 1 });
        await Bun.sleep(1_500);
        expect((await jobs.queue("media").getJob(added.id))?.state).not.toBe(
          "completed",
        );
        expect(runsOf(lan.executor, added.id)).toBe(0);
      } finally {
        await close();
      }
    },
  },
  {
    id: "tcp-e2e.concurrent",
    timeoutMs: 30_000,
    run: async (ctx) => {
      const { jobs, close } = remoteJobs({ url: ctx.url }, ctx.secret);
      try {
        const started = Date.now();
        const added = await Promise.all(
          Array.from({ length: 4 }, () =>
            jobs.queue("media").add("slow", { ms: 400 }),
          ),
        );
        await waitFor(
          async () => {
            const states = await Promise.all(
              added.map(
                async (one) =>
                  (await jobs.queue("media").getJob(one.id))?.state,
              ),
            );
            return states.every((state) => state === "completed");
          },
          { timeout: 15_000, message: "the four jobs never completed" },
        );
        // Four 400 ms jobs in well under 4 × 400 ms: they ran side by side on the session.
        expect(Date.now() - started).toBeLessThan(1_500);
      } finally {
        await close();
      }
    },
  },
  {
    id: "tcp-e2e.unix",
    channel: "unix",
    timeoutMs: 60_000,
    run: async (ctx) => {
      // Short: a socket's path is at most 107 bytes.
      const path = join(ctx.dir, `u${(socketSeq += 1)}.sock`);
      expect(path.length, "the socket's path fits sun_path").toBeLessThan(108);
      const spawned = await ctx.spawn({ EXECUTOR_UNIX: path });
      expect(spawned.url).toBe(`unix://${path}`);
      await endToEnd({ url: spawned.url }, ctx.secret);
    },
  },
  {
    id: "tcp-e2e.tls",
    channel: "tcp+tls",
    timeoutMs: 60_000,
    run: async (ctx) => {
      const made = certificate(ctx.dir);
      if (made === undefined) {
        throw new Error(
          "openssl could not make a certificate for the tcp+tls check",
        );
      }
      const spawned = await ctx.spawn({
        EXECUTOR_TLS_CERT: made.cert,
        EXECUTOR_TLS_KEY: made.key,
      });
      expect(spawned.url).toStartWith("tcp+tls://");
      await endToEnd(
        {
          url: spawned.url,
          tls: {
            ca: readFileSync(made.cert, "utf8"),
            serverName: "executor.test",
          },
        },
        ctx.secret,
      );
    },
  },
];

/**
 * A folder for the run's sockets and certificates, beside the checkout and
 * under no dot-directory, so a container (snap Docker reads neither `/tmp`
 * nor a hidden folder) can be given it at the same path.
 */
export function tcpScratchDir(label: string): string {
  const dir = new URL(
    `../../../../../_scratch/bunnery/executors-cache/tcp-${label}-${process.pid}`,
    import.meta.url,
  ).pathname;
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Starts an executor's tcp server from its spec (`EXECUTOR_BINDING=tcp`
 * added) and builds the checks' context. In a container, `dir` is mounted
 * at its own path, so a socket or a certificate there has one name inside
 * and out.
 */
export async function startForTcp(
  spec: ExternalExecutorSpec,
  options: { seal: boolean; channels: readonly string[] },
  cleanups: (() => unknown)[],
): Promise<TcpCheckContext> {
  const dir = tcpScratchDir(spec.label);
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const container =
    spec.container === undefined
      ? undefined
      : {
          ...spec.container,
          mounts: [...(spec.container.mounts ?? []), `${dir}:${dir}`],
        };
  const tcpSpec: ExternalExecutorSpec = {
    ...spec,
    env: { ...spec.env, EXECUTOR_BINDING: "tcp" },
    ...(container === undefined ? {} : { container }),
  };
  const executor = await spawnExternalExecutor(tcpSpec);
  cleanups.push(() => executor.kill());
  expect(executor.url, "the tcp server listens on a tcp:// URL").toStartWith(
    "tcp://",
  );
  return {
    label: spec.label,
    url: executor.url,
    secret: spec.env?.EXECUTOR_SECRET?.split(",")[0] ?? SECRET,
    executor,
    seal: options.seal,
    channels: new Set(options.channels),
    dir,
    inContainer: container !== undefined,
    hostPid: hostPidOf,
    spawn: async (env = {}) => {
      const spawned = await spawnExternalExecutor({
        ...tcpSpec,
        env: { ...tcpSpec.env, ...env },
      });
      cleanups.push(() => spawned.kill());
      return spawned;
    },
  };
}

/** Every tcp check, in order. */
export const TCP_CHECKS: readonly TcpCheck[] = CHECKS;

/** The default secret, for a context. */
export const TCP_SECRET = SECRET;

// ── Planted faults ──────────────────────────────────────────────────────

/** Which way a frame travels through a proxy. */
export type FrameWay = "to-executor" | "to-gateway";

/** A proxy in front of a tcp executor. */
export interface TcpProxy {
  /** Its `tcp://` URL. */
  readonly url: string;
  /** Stops it. */
  stop: () => void;
}

/** Splits a byte stream into the preface and length-prefixed frames, and joins them again. */
class FrameSplitter {
  #buffer = new Uint8Array(0);
  #preface = false;

  /** Takes bytes; returns what to pass on, each frame through `each`. */
  async feed(
    chunk: Uint8Array,
    each: (frame: Uint8Array) => Promise<Uint8Array>,
  ): Promise<Uint8Array> {
    const joined = new Uint8Array(this.#buffer.length + chunk.length);
    joined.set(this.#buffer, 0);
    joined.set(chunk, this.#buffer.length);
    this.#buffer = joined;
    const out: Uint8Array[] = [];
    if (!this.#preface) {
      if (this.#buffer.length < 8) {
        return new Uint8Array(0);
      }
      out.push(this.#buffer.slice(0, 8));
      this.#buffer = this.#buffer.subarray(8);
      this.#preface = true;
    }
    while (this.#buffer.length >= 4) {
      const size = new DataView(
        this.#buffer.buffer,
        this.#buffer.byteOffset,
        4,
      ).getUint32(0);
      if (this.#buffer.length < 4 + size) {
        break;
      }
      const frame = await each(this.#buffer.slice(4, 4 + size));
      const prefix = new Uint8Array(4);
      new DataView(prefix.buffer).setUint32(0, frame.length);
      out.push(prefix, frame);
      this.#buffer = this.#buffer.subarray(4 + size);
    }
    const total = out.reduce((sum, part) => sum + part.length, 0);
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const part of out) {
      bytes.set(part, at);
      at += part.length;
    }
    return bytes;
  }
}

/** What a proxy does to each frame of one connection. */
export type FrameTamper = (
  way: FrameWay,
  frame: Uint8Array,
) => Promise<Uint8Array>;

/**
 * A loopback proxy that passes every frame through a tamper made for its
 * connection (`perConnection`), the preface untouched. Each direction is
 * fed in order, one chunk at a time, so frames keep their order.
 */
export async function tcpTamperingProxy(
  origin: string,
  perConnection: () => FrameTamper,
): Promise<TcpProxy> {
  const target = endpointOf(origin);
  if ("unix" in target) {
    throw new Error("the tampering proxy fronts a tcp:// executor");
  }
  interface Link {
    upstream?: Socket<undefined>;
    early: Uint8Array[];
    toExecutor: FrameSplitter;
    toGateway: FrameSplitter;
    chain: Promise<void>;
    tamper: FrameTamper;
  }
  const server = Bun.listen<Link>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open: (client) => {
        const link: Link = {
          early: [],
          toExecutor: new FrameSplitter(),
          toGateway: new FrameSplitter(),
          chain: Promise.resolve(),
          tamper: perConnection(),
        };
        client.data = link;
        let back = Promise.resolve();
        void Bun.connect({
          ...target,
          socket: {
            data: (_socket, data) => {
              const chunk = new Uint8Array(data);
              back = back.then(async () => {
                client.write(
                  await link.toGateway.feed(chunk, (frame) =>
                    link.tamper("to-gateway", frame),
                  ),
                );
              });
            },
            close: () => {
              void back.then(() => client.end());
            },
            error: () => {
              client.end();
            },
          },
        }).then((upstream) => {
          link.upstream = upstream;
          for (const chunk of link.early.splice(0)) {
            upstream.write(chunk);
          }
        });
      },
      data: (client, data) => {
        const link = client.data;
        const chunk = new Uint8Array(data);
        link.chain = link.chain.then(async () => {
          const out = await link.toExecutor.feed(chunk, (frame) =>
            link.tamper("to-executor", frame),
          );
          if (link.upstream === undefined) {
            link.early.push(out);
          } else {
            link.upstream.write(out);
          }
        });
      },
      close: (client) => {
        void client.data.chain.then(() => client.data.upstream?.end());
      },
    },
  });
  return {
    url: `tcp://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}

/** Flips the last byte of every frame the executor sends: every tag breaks. */
export function macFlippingTcpProxy(origin: string): Promise<TcpProxy> {
  return tcpTamperingProxy(origin, () => async (way, frame) => {
    if (way === "to-gateway") {
      const out = frame.slice();
      out[out.length - 1] ^= 0x01;
      return out;
    }
    return frame;
  });
}

/**
 * Rewrites every invoke's fences to a claim made now, MAC'd again with the
 * secret (as a test can): no claim the executor sees is ever older. Learns
 * the session id from the `hello` and the `welcome` it carries. Only for an
 * unsealed session.
 */
export function fenceRewritingTcpProxy(
  origin: string,
  secret: string,
): Promise<TcpProxy> {
  const key = encoder.encode(secret);
  return tcpTamperingProxy(origin, () => {
    let dialler = "";
    let sid = "";
    return async (way, frame) => {
      const keys = [key];
      if (way === "to-gateway") {
        if (dialler !== "" && sid === "") {
          const welcome = await decodeBinaryFrame(frame, {
            sid: dialler,
            dir: "e",
            keys,
          });
          if (welcome.ok) {
            sid = `${dialler}.${field(welcome.frame.message, "nonce") ?? ""}`;
          }
        }
        return frame;
      }
      if (sid === "") {
        const hello = await decodeBinaryFrame(frame, {
          sid: "-",
          dir: "g",
          keys,
        });
        if (hello.ok) {
          dialler = field(hello.frame.message, "nonce") ?? "";
        }
        return frame;
      }
      const decoded = await decodeBinaryFrame(frame, { sid, dir: "g", keys });
      if (!decoded.ok || decoded.frame.message.op !== "invoke") {
        return frame;
      }
      const message = decoded.frame.message;
      const jobs = Array.isArray(message.jobs) ? message.jobs : [];
      const rewritten: FrameMessage = {
        ...message,
        jobs: jobs.map((entry) =>
          typeof entry === "object" && entry !== null && !Array.isArray(entry)
            ? { ...entry, fence: `rewritten:${Date.now()}` }
            : entry,
        ),
      };
      const { pn, seq, ack } = decoded.frame;
      return frameOf(
        JSON.stringify(rewritten),
        "invoke",
        { pn, seq, ack },
        { sid, dir: "g", key },
      );
    };
  });
}

// ── The self-test's binary inputs ───────────────────────────────────────

const BINARY_VECTORS = new URL(
  "../remote/fixtures/binary-frame-vectors.json",
  import.meta.url,
);

/** A frame of the binary vectors. */
interface BinaryVector {
  name: string;
  sid: string;
  dir: "g" | "e";
  sealed: boolean;
  pn?: number;
  seq?: number;
  ack?: number;
  json?: string;
  frameHex: string;
  reason?: string;
}

/** The vectors file, read through a guard. */
function binaryVectors(): {
  secret: string;
  sid: string;
  keys: { g: string; e: string };
  accept: BinaryVector[];
  reject: BinaryVector[];
} {
  const file: unknown = JSON.parse(readFileSync(BINARY_VECTORS, "utf8"));
  if (
    typeof file !== "object" ||
    file === null ||
    !("secret" in file) ||
    typeof file.secret !== "string" ||
    !("session" in file) ||
    !("hkdf" in file) ||
    !("accept" in file) ||
    !("reject" in file) ||
    !Array.isArray(file.accept) ||
    !Array.isArray(file.reject)
  ) {
    throw new Error("binary-frame-vectors.json is not the shape this reads");
  }
  const session = file.session;
  const hkdf = file.hkdf;
  const sid =
    typeof session === "object" &&
    session !== null &&
    "sid" in session &&
    typeof session.sid === "string"
      ? session.sid
      : "";
  const keys =
    typeof hkdf === "object" &&
    hkdf !== null &&
    "keys" in hkdf &&
    typeof hkdf.keys === "object" &&
    hkdf.keys !== null &&
    "g" in hkdf.keys &&
    "e" in hkdf.keys &&
    typeof hkdf.keys.g === "string" &&
    typeof hkdf.keys.e === "string"
      ? { g: hkdf.keys.g, e: hkdf.keys.e }
      : { g: "", e: "" };
  return {
    secret: file.secret,
    sid,
    keys,
    accept: file.accept.filter(isBinaryVector),
    reject: file.reject.filter(isBinaryVector),
  };
}

/** Whether a vector entry has the members every frame vector has. */
function isBinaryVector(value: unknown): value is BinaryVector {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    "sid" in value &&
    "dir" in value &&
    "sealed" in value &&
    "frameHex" in value &&
    typeof value.frameHex === "string" &&
    (value.dir === "g" || value.dir === "e")
  );
}

/** One frame for the self-test to build. */
export interface BinaryBuildInput {
  secret: string;
  sid: string;
  dir: "g" | "e";
  pn?: number;
  seq?: number;
  ack?: number;
  json: string;
  seal: boolean;
}

/** The self-test's binary inputs and the answers they must give. */
export interface BinarySelfTestCase {
  input: {
    sign: never[];
    verify: never[];
    secretHash: never[];
    frames: never[];
    binary: BinaryBuildInput[];
    binaryOpen: {
      secret: string;
      sid: string;
      dir: "g" | "e";
      sealed: boolean;
      frameHex: string;
    }[];
    sealKeys: { secret: string; sid: string }[];
  };
  expected: {
    binary: string[];
    binaryOpen: string[];
    sealKeys: { g: string; e: string }[];
  };
}

/**
 * The self-test's binary inputs and what they must give, from the published
 * vectors: each accepted frame built (sealed ones only for an executor that
 * seals), every frame checked as its receiver would (sealed ones accepted
 * only by a sealer), and the sealed session's direction keys.
 */
export function binarySelfTestCase(seal: boolean): BinarySelfTestCase {
  const vectors = binaryVectors();
  const built = vectors.accept.filter((vector) => seal || !vector.sealed);
  const opened = [
    ...vectors.accept.filter((vector) => seal || !vector.sealed),
    ...vectors.reject,
  ];
  return {
    input: {
      // The HTTP half's inputs, empty: this case is about the binary frames.
      sign: [],
      verify: [],
      secretHash: [],
      frames: [],
      binary: built.map((vector) => ({
        secret: vectors.secret,
        sid: vector.sid,
        dir: vector.dir,
        pn: vector.pn,
        seq: vector.seq,
        ack: vector.ack,
        json: vector.json ?? "",
        seal: vector.sealed,
      })),
      binaryOpen: opened.map((vector) => ({
        secret: vectors.secret,
        sid: vector.sid,
        dir: vector.dir,
        sealed: vector.sealed,
        frameHex: vector.frameHex,
      })),
      sealKeys: [{ secret: vectors.secret, sid: vectors.sid }],
    },
    expected: {
      binary: built.map((vector) => vector.frameHex),
      binaryOpen: opened.map((vector) =>
        vector.reason === undefined ? `OK ${vector.json}` : vector.reason,
      ),
      sealKeys: [vectors.keys],
    },
  };
}
