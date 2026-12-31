import type {
  JobsLiveOptions,
  JobsLivePosition,
} from "../../../lib/api/contract";
import { beforeEach, describe, expect, it } from "bun:test";
import { connectJobsLive } from "../../../lib/api/contract";
import { FakeSocket, FakeTimers, hello, queueEvent, settle } from "./fakes";

/**
 * `JobsLive.position()` and `resumeFrom`, over a fake socket: what a
 * process saves, and what its next run asks the server for.
 */

let timers: FakeTimers;

beforeEach(() => {
  FakeSocket.instances = [];
  timers = new FakeTimers();
});

/** A client over the fake socket; not yet connected. */
function client(options: Partial<JobsLiveOptions> = {}) {
  return connectJobsLive({
    url: "ws://localhost/jobs-api/ws",
    createSocket: (url, protocols) => new FakeSocket(url, protocols),
    "~internals": { timers, random: () => 0 },
    ...options,
  });
}

describe("JobsLive.position()", () => {
  it("is undefined before the first hello, then follows the events", async () => {
    const live = client();
    expect(live.position()).toBeUndefined();
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello({ epoch: "e1", seq: 4 }));
    await settle();
    expect(live.position()).toEqual({ epoch: "e1", seq: 4 });
    const seen: string[] = [];
    live.subscribe(["queue/emails"], {
      onEvent: (event) => seen.push(event.id ?? ""),
    });
    socket.receive(queueEvent(9, ["queue/emails"], "completed", { id: "a" }));
    expect(seen).toEqual(["a"]);
    expect(live.position()).toEqual({ epoch: "e1", seq: 9 });
  });

  it("stays before an events() loop's unread events, and moves as it reads", async () => {
    const live = client();
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello({ epoch: "e1", seq: 0 }));
    await settle();
    const iterator = live.events(["queue/emails"]);
    for (const seq of [3, 5, 8])
      socket.receive(queueEvent(seq, ["queue/emails"], "completed"));
    expect(live.position()).toEqual({ epoch: "e1", seq: 2 });
    await iterator.next();
    expect(live.position(), "e3 read, e5 waits").toEqual({
      epoch: "e1",
      seq: 4,
    });
    await iterator.next();
    await iterator.next();
    expect(live.position()).toEqual({ epoch: "e1", seq: 8 });
    await iterator.return?.();
  });

  it("stays before the events a slow-consumer gap dropped until it is read", async () => {
    const live = client();
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello({ epoch: "e1", seq: 0 }));
    await settle();
    const iterator = live.events(["queue/emails"], { maxBuffered: 2 });
    for (const seq of [1, 2, 3, 4])
      socket.receive(queueEvent(seq, ["queue/emails"], "completed"));
    // [gap for 1–3, e4]: a process that dies now resumes after 0, and the
    // server can replay what the loop never saw.
    expect(live.position()).toEqual({ epoch: "e1", seq: 0 });
    const gap = await iterator.next();
    expect(gap.value?.kind === "gap" && gap.value.gap).toMatchObject({
      reason: "slow-consumer",
      fromSeq: 1,
      toSeq: 3,
    });
    expect(live.position()).toEqual({ epoch: "e1", seq: 3 });
    await iterator.return?.();
  });

  it("keeps an older epoch while that epoch's events wait unread", async () => {
    const live = client();
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello({ epoch: "e1", seq: 0 }));
    await settle();
    const iterator = live.events(["queue/emails"]);
    socket.receive(queueEvent(6, ["queue/emails"], "completed"));
    // The server restarts: a new epoch, while e6 of the old one waits.
    socket.drop(1001);
    timers.advance(1_000);
    FakeSocket.last.open();
    FakeSocket.last.receive(hello({ epoch: "e2", seq: 0, sessionId: "s2" }));
    await settle();
    FakeSocket.last.ackAll();
    expect(live.position()).toEqual({ epoch: "e1", seq: 5 });
    await iterator.next();
    const gap = await iterator.next();
    expect(gap.value?.kind === "gap" && gap.value.gap.reason).toBe(
      "epoch-changed",
    );
    expect(live.position()).toEqual({ epoch: "e2", seq: 0 });
    await iterator.return?.();
  });
});

describe("resumeFrom", () => {
  const saved: JobsLivePosition = { epoch: "e1", seq: 41 };

  it("is the position until the first hello", () => {
    expect(client({ resumeFrom: saved }).position()).toEqual(saved);
  });

  it("resumes the first connection's subscriptions after the saved seq", async () => {
    const live = client({ resumeFrom: saved });
    live.subscribe(["queue/emails"], {});
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello({ epoch: "e1", seq: 50 }));
    await settle();
    expect(socket.ops("subscribe")[0]?.resume).toEqual({
      epoch: "e1",
      afterSeq: 41,
    });
  });

  it("tells the subscriptions of an epoch-changed gap when the server is another", async () => {
    const live = client({ resumeFrom: saved });
    const gaps: string[] = [];
    live.subscribe(["queue/emails"], {
      onGap: (gap) => gaps.push(gap.reason),
    });
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello({ epoch: "e9", seq: 3 }));
    await settle();
    // Announced once the server holds the subscription.
    expect(gaps).toEqual([]);
    expect(socket.ops("subscribe")[0]?.resume).toBeUndefined();
    socket.ackAll();
    expect(gaps).toEqual(["epoch-changed"]);
    expect(live.position()).toEqual({ epoch: "e9", seq: 3 });
  });

  it("refuses a malformed position with a TypeError", () => {
    const message =
      "connectJobsLive: resumeFrom must be what position() returned: { epoch, seq } with a non-empty epoch and a non-negative integer seq";
    for (const resumeFrom of [
      null,
      "e1:4",
      { epoch: "", seq: 1 },
      { epoch: "e1", seq: -1 },
      { epoch: "e1", seq: 1.5 },
      { epoch: "e1" },
    ])
      expect(() => client({ resumeFrom: resumeFrom as never })).toThrow(
        message,
      );
  });
});
