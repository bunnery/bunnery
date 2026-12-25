/**
 * The stream reader's two silence rules, over a hand-built signed stream:
 * `livenessTimeoutMs` (nothing at all arrives: the stream counts as cut)
 * and `attemptSilenceMs` (the executor confirmed a job, then left it out of
 * its heartbeats: the job may be lost).
 */

import type { StreamJob } from "../../lib/queue/endpoint/stream";
import type { FrameMessage } from "../../lib/remote/protocol/frame";
import { describe, expect, it } from "bun:test";
import {
  readInvokeStream,
  TextFrameWindow,
} from "../../lib/queue/endpoint/stream";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { encodeTextFrame } from "../../lib/remote/protocol/frame";
import { SECRET } from "../helpers/remoteExecutor";

const KEY = new TextEncoder().encode(SECRET);
const SID = "inv_liveness0001";

/** A signed NDJSON stream whose lines the test pushes, and ends when it says. */
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  let seq = 0;
  return {
    response: new Response(body, {
      headers: { "content-type": "application/x-ndjson" },
    }),
    /** Sends one signed frame. */
    send: async (message: Record<string, unknown>) => {
      seq += 1;
      const line = await encodeTextFrame(message as FrameMessage, {
        sid: SID,
        dir: "e",
        seq,
        ack: 0,
        key: KEY,
        mac: nodeHmacSha256,
      });
      controller.enqueue(new TextEncoder().encode(`${line}\n`));
    },
    /** Ends the body. */
    end: () => controller.close(),
  };
}

/** A job the stream reports on, recording what it was told. */
function job(fence: string) {
  const told: string[] = [];
  const entry: StreamJob = {
    fence,
    accepted: () => told.push("accepted"),
    progress: async () => {
      told.push("progress");
    },
    log: async () => {
      told.push("log");
    },
    outcome: () => told.push("outcome"),
    silent: () => told.push("silent"),
  };
  return { entry, told };
}

/** A heartbeat listing `running`. */
function heartbeat(running: { job: string; attempt: number }[]) {
  return {
    op: "heartbeat",
    running: running.map((entry) => ({ ...entry, since: Date.now() })),
    capacity: { inFlight: running.length, max: 4 },
    at: Date.now(),
  };
}

describe("livenessTimeoutMs", () => {
  it("cuts a stream nothing arrives on, naming the timeout", async () => {
    const wire = stream();
    const { entry } = job("tok:1700000000000");
    const started = Date.now();
    const reading = readInvokeStream(wire.response, {
      sid: SID,
      keys: [KEY],
      mac: nodeHmacSha256,
      format: "ndjson",
      jobs: new Map([["j1", entry]]),
      window: new TextFrameWindow(),
      livenessTimeoutMs: 300,
    });
    await wire.send({
      op: "accepted",
      job: "j1",
      attempt: 1,
      fence: "tok:1700000000000",
      at: Date.now(),
    });
    const end = await reading;
    expect(end).toEqual({
      kind: "cut",
      reason: expect.stringContaining(
        "nothing arrived on it for 300ms, though the executor sends a heartbeat more often",
      ),
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(290);
  });

  it("keeps a stream whose heartbeats keep arriving, past the timeout", async () => {
    const wire = stream();
    const { entry } = job("tok:1700000000000");
    const reading = readInvokeStream(wire.response, {
      sid: SID,
      keys: [KEY],
      mac: nodeHmacSha256,
      format: "ndjson",
      jobs: new Map([["j1", entry]]),
      window: new TextFrameWindow(),
      livenessTimeoutMs: 300,
    });
    for (let index = 0; index < 5; index += 1) {
      await wire.send(heartbeat([]));
      await Bun.sleep(150);
    }
    await wire.send({ op: "close", code: "COMPLETE", at: Date.now() });
    wire.end();
    expect(await reading).toEqual({ kind: "complete" });
  });

  it("waits as long as the response does when unset", async () => {
    const wire = stream();
    const { entry } = job("tok:1700000000000");
    const reading = readInvokeStream(wire.response, {
      sid: SID,
      keys: [KEY],
      mac: nodeHmacSha256,
      format: "ndjson",
      jobs: new Map([["j1", entry]]),
      window: new TextFrameWindow(),
    });
    await Bun.sleep(400);
    await wire.send({ op: "close", code: "COMPLETE", at: Date.now() });
    wire.end();
    expect(await reading).toEqual({ kind: "complete" });
  });
});

describe("attemptSilenceMs", () => {
  it("tells a confirmed job once when the heartbeats leave it out", async () => {
    const wire = stream();
    const { entry, told } = job("tok:1700000000000");
    const reading = readInvokeStream(wire.response, {
      sid: SID,
      keys: [KEY],
      mac: nodeHmacSha256,
      format: "ndjson",
      jobs: new Map([["j1", entry]]),
      window: new TextFrameWindow(),
      attemptSilenceMs: 250,
    });
    await wire.send({
      op: "accepted",
      job: "j1",
      attempt: 1,
      fence: "tok:1700000000000",
      at: Date.now(),
    });
    for (let index = 0; index < 6; index += 1) {
      await Bun.sleep(100);
      await wire.send(heartbeat([]));
    }
    await wire.send({ op: "close", code: "COMPLETE", at: Date.now() });
    wire.end();
    await reading;
    expect(told.filter((word) => word === "silent")).toHaveLength(1);
  });

  it("says nothing while the heartbeats list the job", async () => {
    const wire = stream();
    const { entry, told } = job("tok:1700000000000");
    const reading = readInvokeStream(wire.response, {
      sid: SID,
      keys: [KEY],
      mac: nodeHmacSha256,
      format: "ndjson",
      jobs: new Map([["j1", entry]]),
      window: new TextFrameWindow(),
      attemptSilenceMs: 250,
    });
    await wire.send({
      op: "accepted",
      job: "j1",
      attempt: 1,
      fence: "tok:1700000000000",
      at: Date.now(),
    });
    for (let index = 0; index < 6; index += 1) {
      await Bun.sleep(100);
      await wire.send(heartbeat([{ job: "j1", attempt: 1 }]));
    }
    await wire.send({ op: "close", code: "COMPLETE", at: Date.now() });
    wire.end();
    await reading;
    expect(told).not.toContain("silent");
  });
});
