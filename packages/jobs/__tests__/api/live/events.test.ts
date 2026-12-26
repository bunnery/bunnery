import type { JobsLiveItem } from "../../../lib/api/contract";
import { beforeEach, describe, expect, it } from "bun:test";
import { connectJobsLive } from "../../../lib/api/contract";
import { FakeSocket, FakeTimers, hello, queueEvent, settle } from "./fakes";

/**
 * `JobsLive.events()`, the async iterator, over a fake socket: the test
 * plays the server and reads the items as a `for await` loop would.
 */

let timers: FakeTimers;

beforeEach(() => {
  FakeSocket.instances = [];
  timers = new FakeTimers();
});

/** A live connection over the fake socket, past its `hello`. */
async function connected() {
  const live = connectJobsLive({
    url: "ws://localhost/jobs-api/ws",
    createSocket: (url, protocols) => new FakeSocket(url, protocols),
    "~internals": { timers, random: () => 0 },
  });
  const socket = FakeSocket.last;
  socket.open();
  socket.receive(hello());
  await settle();
  return { live, socket };
}

/** The ids of event items, `gap:<reason>` for gaps. */
function labels(items: readonly JobsLiveItem[]): string[] {
  return items.map((item) =>
    item.kind === "event" ? (item.event.id ?? "") : `gap:${item.gap.reason}`,
  );
}

/** Reads `count` items. */
async function take(
  iterator: AsyncIterator<JobsLiveItem>,
  count: number,
): Promise<JobsLiveItem[]> {
  const items: JobsLiveItem[] = [];
  for (let index = 0; index < count; index++) {
    const next = await iterator.next();
    if (next.done) break;
    items.push(next.value);
  }
  return items;
}

describe("JobsLive.events()", () => {
  it("yields each event once, and gaps inline, in order", async () => {
    const { live, socket } = await connected();
    const iterator = live.events(["queue/emails"]);
    await settle();
    expect(socket.ops("subscribe")[0]?.channels).toEqual(["queue/emails"]);
    socket.receive(queueEvent(1, ["queue/emails"], "completed", { id: "a" }));
    socket.receive({
      type: "gap",
      epoch: "e1",
      fromSeq: 2,
      toSeq: 4,
      reason: "resume-expired",
      channels: ["queue/emails"],
    });
    socket.receive(queueEvent(5, ["queue/emails"], "completed", { id: "b" }));
    // The same event again (a resume replays it): not yielded twice.
    socket.receive(queueEvent(5, ["queue/emails"], "completed", { id: "b" }));
    expect(labels(await take(iterator, 3))).toEqual([
      "a",
      "gap:resume-expired",
      "b",
    ]);
    await iterator.return?.();
  });

  it("hands an event to a waiting loop at once, and filters by type", async () => {
    const { live, socket } = await connected();
    const iterator = live.events(["queue/emails"], { events: ["completed"] });
    const pending = iterator.next();
    socket.receive(queueEvent(1, ["queue/emails"], "added", { id: "x" }));
    socket.receive(queueEvent(2, ["queue/emails"], "completed", { id: "y" }));
    const first = await pending;
    expect(first.done).toBe(false);
    expect(labels([first.value as JobsLiveItem])).toEqual(["y"]);
    await iterator.return?.();
  });

  it("unsubscribes on break", async () => {
    const { live, socket } = await connected();
    socket.receive(queueEvent(1, ["queue/emails"], "completed", { id: "a" }));
    const seen: string[] = [];
    const loop = (async () => {
      for await (const item of live.events(["queue/emails"])) {
        seen.push(...labels([item]));
        if (seen.length > 0) break;
      }
    })();
    await settle();
    socket.receive(queueEvent(2, ["queue/emails"], "completed", { id: "b" }));
    await loop;
    await settle();
    expect(seen).toEqual(["b"]);
    expect(socket.ops("unsubscribe").at(-1)?.channels).toEqual([
      "queue/emails",
    ]);
  });

  it("ends and unsubscribes when the signal aborts, a pending read included", async () => {
    const { live, socket } = await connected();
    const controller = new AbortController();
    const iterator = live.events(["queue/emails"], {
      signal: controller.signal,
    });
    await settle();
    const pending = iterator.next();
    controller.abort();
    expect(await pending).toEqual({ done: true, value: undefined });
    await settle();
    expect(socket.ops("unsubscribe")).toHaveLength(1);
    // An aborted signal ends a new one at once, subscribing nothing.
    const again = live.events(["queue/other"], { signal: controller.signal });
    expect(await again.next()).toEqual({ done: true, value: undefined });
    await settle();
    expect(
      socket
        .ops("subscribe")
        .some((frame) => frame.channels.includes("queue/other")),
    ).toBe(false);
  });

  it("ends quietly on close(), after the items already waiting", async () => {
    const { live, socket } = await connected();
    const iterator = live.events(["queue/emails"]);
    await settle();
    socket.receive(queueEvent(1, ["queue/emails"], "completed", { id: "a" }));
    live.close();
    expect(labels(await take(iterator, 5))).toEqual(["a"]);
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    // One made while closed ends at once.
    expect(await live.events(["queues"]).next()).toEqual({
      done: true,
      value: undefined,
    });
  });

  it("waits for a client not started yet, and yields once it is open", async () => {
    const live = connectJobsLive({
      url: "ws://localhost/jobs-api/ws",
      createSocket: (url, protocols) => new FakeSocket(url, protocols),
      "~internals": { timers, random: () => 0, deferStart: true },
    });
    expect(FakeSocket.instances).toHaveLength(0);
    const iterator = live.events(["queue/emails"]);
    const pending = iterator.next();
    live.open();
    const socket = FakeSocket.last;
    socket.open();
    socket.receive(hello());
    await settle();
    expect(socket.ops("subscribe")[0]?.channels).toEqual(["queue/emails"]);
    socket.receive(queueEvent(1, ["queue/emails"], "completed", { id: "a" }));
    expect(labels([(await pending).value as JobsLiveItem])).toEqual(["a"]);
    await iterator.return?.();
  });

  it("ends when the connection is refused", async () => {
    const { live, socket } = await connected();
    const iterator = live.events(["queue/emails"]);
    await settle();
    const pending = iterator.next();
    socket.drop(4401);
    expect(live.snapshot().state).toBe("refused");
    expect(await pending).toEqual({ done: true, value: undefined });
  });

  it("ends when every channel is refused, not while one is held", async () => {
    const { live, socket } = await connected();
    const one = live.events(["queue/secret", "queue/emails"]);
    const all = live.events(["queue/secret"]);
    await settle();
    const frames = socket.ops("subscribe");
    for (const frame of frames)
      socket.receive({
        type: "ack",
        id: frame.id,
        op: "subscribe",
        channels: frame.channels.filter((name) => name !== "queue/secret"),
        rejected: [
          {
            channel: "queue/secret",
            code: "FORBIDDEN",
            status: 403,
            detail: "forbidden",
          },
        ],
        seq: 0,
      });
    expect(await all.next()).toEqual({ done: true, value: undefined });
    socket.receive(queueEvent(1, ["queue/emails"], "completed", { id: "a" }));
    expect(labels(await take(one, 1))).toEqual(["a"]);
    await one.return?.();
  });

  it("past maxBuffered, replaces the oldest waiting items with one slow-consumer gap", async () => {
    const { live, socket } = await connected();
    const iterator = live.events(["queue/emails"], { maxBuffered: 3 });
    await settle();
    for (let seq = 1; seq <= 6; seq++)
      socket.receive(
        queueEvent(seq, ["queue/emails"], "completed", { id: `e${seq}` }),
      );
    const items = await take(iterator, 3);
    // Three waiting at most, the gap counted: the newest two survive.
    expect(labels(items)).toEqual(["gap:slow-consumer", "e5", "e6"]);
    const gap = items[0];
    expect(gap?.kind === "gap" && gap.gap).toEqual({
      type: "gap",
      epoch: "e1",
      // e1 to e4 dropped: e1 and e2 for the first overflow, e3 and e4 as it grew.
      fromSeq: 1,
      toSeq: 4,
      reason: "slow-consumer",
      channels: ["queue/emails"],
    });
    // Once read, a new overflow says so again.
    for (let seq = 7; seq <= 10; seq++)
      socket.receive(
        queueEvent(seq, ["queue/emails"], "completed", { id: `e${seq}` }),
      );
    expect(labels(await take(iterator, 3))).toEqual([
      "gap:slow-consumer",
      "e9",
      "e10",
    ]);
    await iterator.return?.();
  });

  it("with maxBuffered 1, the gap alone stands for what was dropped", async () => {
    const { live, socket } = await connected();
    const iterator = live.events(["queue/emails"], { maxBuffered: 1 });
    await settle();
    socket.receive(queueEvent(1, ["queue/emails"], "completed", { id: "a" }));
    socket.receive(queueEvent(2, ["queue/emails"], "completed", { id: "b" }));
    socket.receive(queueEvent(3, ["queue/emails"], "completed", { id: "c" }));
    expect(labels(await take(iterator, 1))).toEqual(["gap:slow-consumer"]);
    socket.receive(queueEvent(4, ["queue/emails"], "completed", { id: "d" }));
    expect(labels(await take(iterator, 1))).toEqual(["d"]);
    await iterator.return?.();
  });

  it("refuses bad arguments with a TypeError", async () => {
    const { live } = await connected();
    expect(() => live.events("queues" as never)).toThrow(
      "JobsLive.events: channels must be an array of channel names",
    );
    expect(() => live.events(["queues"], { maxBuffered: 0 })).toThrow(
      "JobsLive.events: maxBuffered must be a positive integer",
    );
    expect(() => live.events(["queues"], { maxBuffered: 1.5 })).toThrow(
      "maxBuffered must be a positive integer",
    );
    expect(() =>
      live.events(["queues"], { signal: {} as AbortSignal }),
    ).toThrow("JobsLive.events: signal must be an AbortSignal");
  });
});
