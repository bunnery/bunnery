/**
 * Resuming a `tcp` session after its connection drops: the worker dials
 * again with `hello.resume`, the executor answers `welcome.resumed`, and
 * both send again what the other lacks, a binary frame under a new packet
 * number. Over loopback the frames are MAC'd; over a LAN address they are
 * sealed, and stay sealed on the resumed connection. A relay in front of
 * the executor cuts every connection while a job runs.
 */

import type { Socket } from "bun";
import type { TcpChunker } from "../helpers/tcpChunker";
import { afterEach, describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { networkInterfaces } from "node:os";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote";
import { FLAG_HANDSHAKE, FLAG_SEALED } from "../../lib/remote/protocol/binary";
import { serveTcp } from "../../lib/remote/serve";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";
import { framesOf, joined, startTcpChunker } from "../helpers/tcpChunker";

const cleanup: (() => unknown)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});

/** A marker in the job's data and result: never on the wire when sealed. */
const MARKER = "marker-91c2-resumed-plaintext";

/** A handler held until the test opens its gate, counting its runs. */
function gated() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const gate = { runs: 0, open };
  const executor = createRemoteExecutor({
    secret: SECRET,
    handlers: {
      slow: async (job) => {
        gate.runs += 1;
        await job.updateProgress(10);
        await opened;
        await job.updateProgress(90);
        return job.data;
      },
    },
  });
  return { gate, executor };
}

/** A context on a memory driver, closed after the test. */
function context(): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("rtcpr"),
    driver: new MemoryDriver(),
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  return jobs;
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

/** Runs one job across a cut on `host`; what the relay saw. */
async function acrossACut(host: string): Promise<{
  relay: TcpChunker;
  runs: number;
  sessions: unknown;
  result: unknown;
}> {
  const { gate, executor } = gated();
  const server = serveTcp(executor, { port: 0, hostname: host });
  cleanup.push(() => server.stop(true));
  const relay = startTcpChunker({
    host,
    port: server.port!,
    hostname: host,
    chunkBytes: 4_096,
  });
  cleanup.push(() => relay.stop());
  const jobs = context();
  const worker = jobs.remoteWorker(
    "media",
    {
      url: `tcp://${host}:${relay.port}`,
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
    } as never,
    { pollInterval: 5, maxBlock: 10, publish: true },
  );
  void worker.run();
  cleanup.push(() => worker.close({ force: true }));
  const job = await jobs.queue("media").add("slow", { marker: MARKER });
  await waitFor(() => gate.runs === 1, { timeout: 10_000 });
  relay.cut();
  // The outcome is made while the connection is down or coming back.
  gate.open();
  await waitFor(
    async () =>
      (await jobs.queue("media").getJob(job.id))?.state === "completed",
    {
      timeout: 20_000,
      message: async () =>
        `job never completed: ${JSON.stringify(await jobs.queue("media").getJob(job.id))}`,
    },
  );
  const done = await jobs.queue("media").getJob(job.id);
  return {
    relay,
    runs: gate.runs,
    sessions: worker.target.remote?.sessions,
    result: done?.returnValue,
  };
}

describe("a tcp session across a cut", () => {
  it("resumes on a new connection over loopback, the handler run once", async () => {
    const { relay, runs, sessions, result } = await acrossACut("127.0.0.1");
    expect(result).toEqual({ marker: MARKER });
    expect(runs).toBe(1);
    expect(relay.accepted).toBeGreaterThanOrEqual(2);
    expect(sessions).toMatchObject({ resumed: 1, lost: 0 });
  }, 40_000);

  const lan = lanAddress();
  const sealed = lan === undefined ? it.skip : it;
  if (lan === undefined) {
    console.warn(
      "SKIP the sealed tcp resume test: no non-loopback IPv4 address",
    );
  }
  sealed(
    "resumes sealed over a LAN address: the resumed connection's frames are sealed too, and the data never crosses in the clear",
    async () => {
      const { relay, runs, sessions, result } = await acrossACut(lan!);
      expect(result).toEqual({ marker: MARKER });
      expect(runs).toBe(1);
      expect(sessions).toMatchObject({ resumed: 1, lost: 0 });
      const last = relay.accepted - 1;
      expect(last).toBeGreaterThanOrEqual(1);
      for (let i = 0; i <= last; i++) {
        for (const side of [relay.fromClient[i]!, relay.fromServer[i]!]) {
          const bytes = joined(side);
          expect(Buffer.from(bytes).includes(Buffer.from(MARKER))).toBe(false);
        }
      }
      // On the resumed connection: the welcome is MAC'd, and every frame
      // after it from the executor is sealed, the replay included.
      const frames = framesOf(joined(relay.fromServer[last]!)).frames;
      expect(frames.length).toBeGreaterThan(1);
      // A frame's flags are its fourth byte.
      expect(frames[0]![3]! & FLAG_HANDSHAKE).not.toBe(0);
      expect(frames[0]![3]! & FLAG_SEALED).toBe(0);
      for (const frame of frames.slice(1)) {
        expect(frame[3]! & FLAG_SEALED).not.toBe(0);
      }
    },
    40_000,
  );
});

/**
 * A relay whose first connection can go silent: once `stall()` is called,
 * its bytes are dropped and its close is not passed on, so the executor
 * keeps that connection open, as behind a network that lost it.
 */
function stallingRelay(port: number) {
  interface Pair {
    /** The other side, once open. */
    peer?: Socket<Pair>;
    /** Bytes that arrived before the other side opened. */
    queued: Uint8Array[];
    /** Which connection this is. */
    index: number;
  }
  let accepted = 0;
  let stalled = false;
  const live = new Set<Socket<Pair>>();
  /** When the executor's side of each connection closed. */
  const serverClosed: number[] = [];
  const silent = (pair: Pair) => stalled && pair.index === 0;
  const listener = Bun.listen<Pair>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(client) {
        const index = accepted++;
        client.data = { queued: [], index };
        live.add(client);
        void Bun.connect<Pair>({
          hostname: "127.0.0.1",
          port,
          data: { peer: client, queued: [], index },
          socket: {
            open(server) {
              live.add(server);
              client.data.peer = server;
              for (const bytes of client.data.queued.splice(0)) {
                server.write(bytes);
              }
            },
            data(server, bytes) {
              if (!silent(server.data)) {
                server.data.peer?.write(bytes);
              }
            },
            close(server) {
              live.delete(server);
              serverClosed[server.data.index] = Date.now();
              if (!silent(server.data)) {
                server.data.peer?.end();
              }
            },
          },
        });
      },
      data(client, bytes) {
        if (silent(client.data)) {
          return;
        }
        if (client.data.peer === undefined) {
          client.data.queued.push(new Uint8Array(bytes));
        } else {
          client.data.peer.write(bytes);
        }
      },
      close(client) {
        live.delete(client);
        if (!silent(client.data)) {
          client.data.peer?.end();
        }
      },
    },
  });
  return {
    port: listener.port,
    serverClosed,
    get accepted() {
      return accepted;
    },
    stall: () => {
      stalled = true;
    },
    stop: () => {
      listener.stop(true);
      for (const socket of live) {
        socket.terminate();
      }
    },
  };
}

describe("a tcp connection that goes silent", () => {
  it("is superseded by the resumed one: the executor closes the old connection, which it would otherwise hold open", async () => {
    const { gate, executor } = gated();
    const server = serveTcp(executor, { port: 0, hostname: "127.0.0.1" });
    cleanup.push(() => server.stop(true));
    const relay = stallingRelay(server.port!);
    cleanup.push(() => relay.stop());
    const jobs = context();
    const worker = jobs.remoteWorker(
      "media",
      {
        url: `tcp://127.0.0.1:${relay.port}`,
        secret: SECRET,
        health: { canary: false, readinessIntervalMs: 0 },
        heartbeat: { keepaliveMs: 1_000 },
      } as never,
      { pollInterval: 5, maxBlock: 10, publish: true },
    );
    void worker.run();
    cleanup.push(() => worker.close({ force: true }));
    const job = await jobs.queue("media").add("slow", { marker: MARKER });
    await waitFor(() => gate.runs === 1, { timeout: 10_000 });
    // Silent from here: the worker's liveness drops it, and the executor
    // never hears of that.
    relay.stall();
    await waitFor(() => relay.accepted >= 2, { timeout: 15_000 });
    await waitFor(() => relay.serverClosed[0] !== undefined, {
      timeout: 5_000,
      message: () => "the executor kept the silent connection open",
    });
    gate.open();
    await waitFor(
      async () =>
        (await jobs.queue("media").getJob(job.id))?.state === "completed",
      { timeout: 15_000 },
    );
    expect(gate.runs).toBe(1);
    expect(worker.target.remote?.sessions).toMatchObject({
      resumed: 1,
      lost: 0,
    });
  }, 40_000);
});
