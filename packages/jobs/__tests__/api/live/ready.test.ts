import type { JobsApiAckRejection } from "../../../lib/api/contract";
import { beforeEach, describe, expect, it } from "bun:test";
import { connectJobsLive } from "../../../lib/api/contract";
import { FakeSocket, FakeTimers, hello, settle } from "./fakes";

/**
 * `JobsLiveSubscription.ready`, over a fake socket the test plays the
 * server for: it settles on the server's answer, never before.
 */

let timers: FakeTimers;

beforeEach(() => {
  FakeSocket.instances = [];
  timers = new FakeTimers();
});

/** A client over the fake socket; `open` makes it live. */
async function client(open = true) {
  const live = connectJobsLive({
    url: "ws://localhost/jobs-api/ws",
    createSocket: (url, protocols) => new FakeSocket(url, protocols),
    "~internals": { timers, random: () => 0 },
  });
  const socket = FakeSocket.last;
  if (open) {
    socket.open();
    socket.receive(hello());
    await settle();
  }
  return { live, socket };
}

/** Whether `promise` has settled, and how, after the queued work ran. */
async function state(
  promise: Promise<unknown>,
): Promise<"pending" | "resolved" | "rejected"> {
  let result: "pending" | "resolved" | "rejected" = "pending";
  promise.then(
    () => (result = "resolved"),
    () => (result = "rejected"),
  );
  await settle();
  return result;
}

/** A refusal of `channel`, as an ack carries it. */
function refusal(channel: string): JobsApiAckRejection {
  return { channel, code: "FORBIDDEN", status: 403, detail: "not allowed" };
}

describe("JobsLiveSubscription.ready", () => {
  it("resolves once the server acks the subscription, not when the frame is sent", async () => {
    const { live, socket } = await client();
    const sub = live.subscribe(["queue/emails"], { events: ["failed"] });
    await settle();
    expect(socket.ops("subscribe")).toHaveLength(1);
    expect(await state(sub.ready), "sent, not acked").toBe("pending");
    socket.ackAll();
    expect(await state(sub.ready)).toBe("resolved");
  });

  it("waits through the connection, and resolves for a channel another hold already has", async () => {
    const { live, socket } = await client(false);
    const first = live.subscribe(["queues"]);
    expect(await state(first.ready), "not connected yet").toBe("pending");
    socket.open();
    socket.receive(hello());
    await settle();
    expect(await state(first.ready), "connected, not acked").toBe("pending");
    socket.ackAll();
    expect(await state(first.ready)).toBe("resolved");
    // The server already holds `queues` for every type: nothing to send.
    const second = live.subscribe(["queues"], { events: ["added"] });
    expect(await state(second.ready)).toBe("resolved");
    expect(socket.ops("subscribe")).toHaveLength(0);
  });

  it("rejects with the refusals as the cause when the server refuses a channel", async () => {
    const { live, socket } = await client();
    const refused = live.subscribe(["queue/secret", "queues"]);
    const accepted = live.subscribe(["queues"]);
    await settle();
    const [frame] = socket.ops("subscribe");
    socket.receive({
      type: "ack",
      id: frame.id,
      op: "subscribe",
      channels: ["queues"],
      rejected: [refusal("queue/secret")],
      seq: 0,
    });
    const error = await refused.ready.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "the server refused queue/secret (FORBIDDEN)",
    );
    expect((error as Error).cause).toEqual([refusal("queue/secret")]);
    // Negative control: the hold on the accepted channel alone resolves.
    expect(await state(accepted.ready)).toBe("resolved");
  });

  it("rejects when the client closes first, with the reason as the cause", async () => {
    const { live } = await client();
    const sub = live.subscribe(["queues"]);
    live.close();
    const error = await sub.ready.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect((error as Error).cause).toBe("closed");
  });

  it("is a new promise after update() with other channels", async () => {
    const { live, socket } = await client();
    const sub = live.subscribe(["queues"]);
    await settle();
    socket.ackAll();
    const before = sub.ready;
    expect(await state(before)).toBe("resolved");
    sub.update(["queues"], {});
    expect(sub.ready, "the same channels: the same promise").toBe(before);
    sub.update(["queue/emails"]);
    expect(sub.ready).not.toBe(before);
    expect(await state(sub.ready)).toBe("pending");
    socket.ackAll();
    expect(await state(sub.ready)).toBe("resolved");
  });

  describe("a rejection nobody reads", () => {
    /** Runs the fixture in a process of its own, and reads its count. */
    const run = (...args: string[]) => {
      const result = Bun.spawnSync({
        cmd: [
          process.execPath,
          new URL("./unreadReady.fixture.ts", import.meta.url).pathname,
          ...args,
        ],
        stdout: "pipe",
        stderr: "pipe",
      });
      return result.stdout.toString().trim();
    };

    it("is not reported as unhandled", () => {
      expect(run()).toBe("unhandled: 0");
    });

    it("negative control: a bare rejected promise is reported", () => {
      expect(run("plant")).toBe("unhandled: 1");
    });
  });
});
