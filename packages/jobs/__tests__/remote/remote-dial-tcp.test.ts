/**
 * `dialTcp`: a real remote executor dialling out to a worker that listens
 * over TCP, TLS or a Unix socket (binding `tcp-reverse`). Jobs run through
 * it over loopback, a Unix socket and TLS; a relay in front of the worker
 * cuts the connection while a job runs, and the session resumes, sealed
 * when the path is not confidential; a worker that does not list the
 * executor's name refuses it with a signed EXECUTOR_UNKNOWN, which the
 * executor logs.
 */

import type { RemoteDialer } from "../../lib/remote/serve";
import { getPort, noopLogger } from "@bunnery/common";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote";
import { dialTcp } from "../../lib/remote/serve";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";
import { joined, startTcpChunker } from "../helpers/tcpChunker";

const cleanup: (() => unknown)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});

/** A marker in the job's data and result: never on the wire when sealed. */
const MARKER = "marker-5d0e-dialled-plaintext";

function context(): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("rdtcp"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  return jobs;
}

/** A worker whose target listens at `url`. */
function listening(
  jobs: BunJobs,
  url: string,
  extra: {
    executors?: string[];
    tls?: { cert: string; key: string; ca?: string; requestCert?: boolean };
  } = {},
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      listen: {
        url,
        ...(extra.tls === undefined ? {} : { tls: extra.tls }),
        ...(extra.executors === undefined
          ? {}
          : { executors: extra.executors }),
      },
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { resumeWindowMs: 10_000 },
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 10_000 },
  );
  void worker.run();
  cleanup.push(() => worker.close({ force: true }));
  return worker;
}

/** An executor whose `slow` handler waits for the test's gate, and its logs. */
function gatedExecutor() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const gate = { runs: 0, open };
  const logs: { level: string; message: string }[] = [];
  const executor = createRemoteExecutor({
    secret: SECRET,
    handlers: {
      slow: async (job) => {
        gate.runs += 1;
        await opened;
        return job.data;
      },
      quick: async (job) => job.data,
    },
    onLog: (level, message) => logs.push({ level, message }),
  });
  return { gate, executor, logs };
}

function dialing(
  executor: ReturnType<typeof createRemoteExecutor>,
  options: Parameters<typeof dialTcp>[1],
): RemoteDialer {
  const dialer = dialTcp(executor, options);
  cleanup.push(() => dialer.stop(true));
  return dialer;
}

async function completed(jobs: BunJobs, id: string, timeout = 15_000) {
  await waitFor(
    async () => (await jobs.queue("media").getJob(id))?.state === "completed",
    {
      timeout,
      message: async () =>
        `job ${id} is ${(await jobs.queue("media").getJob(id))?.state}`,
    },
  );
  return (await jobs.queue("media").getJob(id))!;
}

/** This machine's first non-loopback IPv4 address, if it has one. */
function lanAddress(): string | undefined {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) {
        return entry.address;
      }
    }
  }
  return undefined;
}

describe("dialTcp: an executor dials a listening worker", () => {
  it("runs a job over loopback tcp", async () => {
    const jobs = context();
    const url = `tcp://127.0.0.1:${await getPort()}`;
    const worker = listening(jobs, url);
    const { executor } = gatedExecutor();
    const dialer = dialing(executor, { url, name: "media-executor" });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    expect(dialer.sessions).toBe(1);
    const job = await jobs.queue("media").add("quick", { n: 1 });
    expect((await completed(jobs, job.id)).returnValue).toEqual({ n: 1 });
    expect(worker.target.remote).toMatchObject({ binding: "tcp-reverse" });
  });

  it("runs a job over a unix socket, with two sessions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bun-jobs-dialtcp-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const jobs = context();
    const url = `unix://${join(dir, "worker.sock")}`;
    listening(jobs, url);
    const { executor } = gatedExecutor();
    const dialer = dialing(executor, { url, sessions: 2 });
    await waitFor(() => dialer.sessions === 2, { timeout: 5_000 });
    const job = await jobs.queue("media").add("quick", "unix");
    expect((await completed(jobs, job.id)).returnValue).toBe("unix");
  });

  it("refuses unusable options before dialling", () => {
    const { executor } = gatedExecutor();
    const cases: [unknown, string][] = [
      [{}, "url must be the worker's address"],
      [
        { url: "https://worker" },
        "url: the scheme must be tcp+tls:, tcp: or unix:",
      ],
      [
        { url: "tcp://127.0.0.1:7443", tls: { ca: "x" } },
        "tls is for a tcp+tls: url, not tcp:",
      ],
      [
        { url: "tcp+tls://w:7443", tls: { cert: "c" } },
        "with cert and key together",
      ],
      [
        { url: "tcp://127.0.0.1:7443", sessions: 65 },
        "sessions must be a whole number from 1 to 64",
      ],
      [
        { url: "tcp://127.0.0.1:7443", maxFrameBytes: 10 },
        "maxFrameBytes must be a whole number of bytes from 65536",
      ],
      [
        { url: "tcp://127.0.0.1:7443", port: 1 },
        "dialTcp() does not take port: it takes url, name, tls",
      ],
    ];
    for (const [options, message] of cases) {
      expect(
        () => dialTcp(executor, options as never),
        JSON.stringify(options),
      ).toThrow(message);
    }
    expect(() =>
      dialTcp((() => {}) as never, { url: "tcp://127.0.0.1:1" }),
    ).toThrow(
      "the first argument is the executor createRemoteExecutor() returns",
    );
  });
});

describe("dialTcp: refusals", () => {
  it("is refused by name with a signed EXECUTOR_UNKNOWN, logged with its code; a listed name runs", async () => {
    const jobs = context();
    const url = `tcp://127.0.0.1:${await getPort()}`;
    listening(jobs, url, { executors: ["media-1"] });
    const intruder = gatedExecutor();
    const refused = dialing(intruder.executor, { url, name: "intruder" });
    await waitFor(
      () =>
        intruder.logs.some(
          (line) =>
            // A refusal, not a failure to reach it: dialled again after 30 s.
            line.message.includes("refused this executor (EXECUTOR_UNKNOWN)") &&
            line.message.includes("dialling again in 30s"),
        ),
      { timeout: 5_000 },
    );
    expect(refused.connected).toBe(false);

    const listed = gatedExecutor();
    const admitted = dialing(listed.executor, { url, name: "media-1" });
    await waitFor(() => admitted.connected, { timeout: 5_000 });
    const job = await jobs.queue("media").add("quick", "listed");
    expect((await completed(jobs, job.id)).returnValue).toBe("listed");
  });
});

/**
 * Runs one held job across a cut of a relay on `host` in front of a worker
 * listening on loopback: the worker vouches for its own side, so a seal is
 * there only when the executor, dialling `host`, asks for one.
 */
async function acrossACut(host: string) {
  const jobs = context();
  const port = await getPort();
  const worker = listening(jobs, `tcp://127.0.0.1:${port}`);
  const relay = startTcpChunker({
    host: "127.0.0.1",
    port,
    hostname: host,
    chunkBytes: 4_096,
  });
  cleanup.push(() => relay.stop());
  const { gate, executor } = gatedExecutor();
  const dialer = dialing(executor, { url: `tcp://${host}:${relay.port}` });
  await waitFor(() => dialer.connected, { timeout: 5_000 });
  const job = await jobs.queue("media").add("slow", { marker: MARKER });
  await waitFor(() => gate.runs === 1, { timeout: 10_000 });
  relay.cut();
  gate.open();
  const done = await completed(jobs, job.id, 20_000);
  return {
    relay,
    runs: gate.runs,
    result: done.returnValue,
    sessions: worker.target.remote?.sessions,
  };
}

describe("dialTcp: resume after a cut", () => {
  it("resumes its session on a new connection over loopback, the handler run once", async () => {
    const { relay, runs, result, sessions } = await acrossACut("127.0.0.1");
    expect(result).toEqual({ marker: MARKER });
    expect(runs).toBe(1);
    expect(relay.accepted).toBeGreaterThanOrEqual(2);
    expect(sessions).toMatchObject({ resumed: 1 });
  }, 40_000);

  const lan = lanAddress();
  const sealed = lan === undefined ? it.skip : it;
  if (lan === undefined) {
    console.warn(
      "SKIP the sealed dialTcp resume test: no non-loopback IPv4 address",
    );
  }
  sealed(
    "asks for a seal over a LAN address, which the loopback worker would not give unasked, and the data never crosses in the clear, before or after the cut",
    async () => {
      const { relay, runs, result } = await acrossACut(lan!);
      expect(result).toEqual({ marker: MARKER });
      expect(runs).toBe(1);
      for (let i = 0; i < relay.accepted; i++) {
        for (const side of [relay.fromClient[i], relay.fromServer[i]]) {
          expect(
            Buffer.from(joined(side)).includes(Buffer.from(MARKER)),
            `connection ${i}`,
          ).toBe(false);
        }
      }
    },
    40_000,
  );
});

describe("dialTcp over tcp+tls", () => {
  let dir = "";
  let server: { cert: string; key: string } | undefined;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "bun-jobs-dialtcp-tls-"));
    server = selfSigned(dir, "worker.test");
    if (server === undefined) {
      console.warn("SKIP the dialTcp tls tests: openssl is not available");
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("runs a job over TLS with the worker's certificate trusted", async () => {
    if (server === undefined) {
      return;
    }
    const jobs = context();
    const url = `tcp+tls://127.0.0.1:${await getPort()}`;
    listening(jobs, url, { tls: server });
    const { executor } = gatedExecutor();
    const dialer = dialing(executor, {
      url,
      tls: { ca: server.cert, serverName: "worker.test" },
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    const job = await jobs.queue("media").add("quick", "tls");
    expect((await completed(jobs, job.id)).returnValue).toBe("tls");
  });
});

/** A self-signed certificate and key for `name` (and 127.0.0.1), or `undefined` without openssl. */
function selfSigned(
  directory: string,
  name: string,
): { cert: string; key: string } | undefined {
  const made = Bun.spawnSync([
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
    `/CN=${name}`,
    "-addext",
    `subjectAltName=DNS:${name},IP:127.0.0.1`,
    "-keyout",
    join(directory, `${name}.key`),
    "-out",
    join(directory, `${name}.pem`),
  ]);
  if (made.exitCode !== 0) {
    return undefined;
  }
  return {
    cert: readFileSync(join(directory, `${name}.pem`), "utf8"),
    key: readFileSync(join(directory, `${name}.key`), "utf8"),
  };
}
