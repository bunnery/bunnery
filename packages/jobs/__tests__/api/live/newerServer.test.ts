import type { JsonObject } from "@bunnery/contract";
import type { JobsApiGapMessage } from "../../../lib/api/contract";
import { beforeEach, describe, expect, it } from "bun:test";
import { connectJobsLive } from "../../../lib/api/contract";
import { FakeSocket, FakeTimers, hello, settle } from "./fakes";

/**
 * What the live client does with a value a newer server may send and this
 * client does not know: an error code, a gap reason, a mode or an event
 * source. Each is read as a known catch-all, so the frame still settles what
 * it answers; a member that is not a string at all still drops the frame,
 * which each case's negative control shows.
 */

let timers: FakeTimers;

beforeEach(() => {
  FakeSocket.instances = [];
  timers = new FakeTimers();
});

/** A client over the fake socket, after the handshake when `greeting` is given. */
async function client(greeting: JsonObject | undefined = { ...hello() }) {
  const live = connectJobsLive({
    url: "ws://localhost/jobs-api/ws",
    createSocket: (url, protocols) => new FakeSocket(url, protocols),
    "~internals": { timers, random: () => 0 },
  });
  const socket = FakeSocket.last;
  socket.open();
  if (greeting !== undefined) {
    socket.receiveJson(greeting);
    await settle();
  }
  return { live, socket };
}

/** Whether `promise` has settled, and how, after the queued work ran. */
async function state(
  promise: Promise<void>,
): Promise<"pending" | "resolved" | "rejected"> {
  let result: "pending" | "resolved" | "rejected" = "pending";
  promise.then(
    () => (result = "resolved"),
    () => (result = "rejected"),
  );
  await settle();
  return result;
}

/** The id of the one subscribe the client sent. */
function subscribeId(socket: FakeSocket): string {
  const [frame] = socket.ops("subscribe");
  return frame.id;
}

describe("a value from a newer server", () => {
  it("an error code it does not know is read as INTERNAL: the refused subscribe is asked again after a backoff", async () => {
    const { live, socket } = await client();
    live.subscribe(["queue/a"]);
    await settle();
    const id = subscribeId(socket);
    socket.sent.length = 0;
    const before = timers.pending().length;
    socket.receiveJson({
      type: "error",
      id,
      code: "A_CODE_FROM_LATER",
      status: 500,
      detail: "something new",
    });
    expect(timers.pending()).toHaveLength(before + 1);
    timers.advance(2_000);
    await settle();
    expect(socket.ops("subscribe").flatMap((frame) => frame.channels)).toEqual([
      "queue/a",
    ]);
  });

  it("negative control: an error code that is not a string drops the frame, and nothing is asked again", async () => {
    const { live, socket } = await client();
    live.subscribe(["queue/a"]);
    await settle();
    const id = subscribeId(socket);
    socket.sent.length = 0;
    const before = timers.pending().length;
    socket.receiveJson({
      type: "error",
      id,
      code: 42,
      status: 500,
      detail: "malformed",
    });
    expect(timers.pending()).toHaveLength(before);
    timers.advance(2_000);
    await settle();
    expect(socket.ops("subscribe")).toHaveLength(0);
  });

  it("a rejection code it does not know still settles the subscribe: the channel is refused, as INTERNAL", async () => {
    const { live, socket } = await client();
    const refused = live.subscribe(["queue/secret"]);
    await settle();
    socket.receiveJson({
      type: "ack",
      id: subscribeId(socket),
      op: "subscribe",
      channels: [],
      rejected: [
        { channel: "queue/secret", code: "A_CODE_FROM_LATER", status: 451 },
      ],
      seq: 0,
    });
    expect(await state(refused.ready)).toBe("rejected");
    expect(refused.rejected().map((rejection) => rejection.code)).toEqual([
      "INTERNAL",
    ]);
  });

  it("negative control: a rejection code that is not a string drops the ack, and the subscribe stays pending", async () => {
    const { live, socket } = await client();
    const refused = live.subscribe(["queue/secret"]);
    await settle();
    socket.receiveJson({
      type: "ack",
      id: subscribeId(socket),
      op: "subscribe",
      channels: [],
      rejected: [{ channel: "queue/secret", code: 42, status: 451 }],
      seq: 0,
    });
    expect(await state(refused.ready)).toBe("pending");
    expect(refused.rejected()).toEqual([]);
  });

  it("a gap reason it does not know is read as resume-expired: every holder refetches", async () => {
    const { live } = await client();
    const gaps: JobsApiGapMessage[] = [];
    live.subscribe(["queue/a"], { onGap: (gap) => gaps.push(gap) });
    live.subscribe(["queue/b"], { onGap: (gap) => gaps.push(gap) });
    await settle();
    FakeSocket.last.receiveJson({
      type: "gap",
      epoch: "e1",
      fromSeq: 3,
      toSeq: 9,
      reason: "a-reason-from-later",
    });
    expect(gaps.map((gap) => gap.reason)).toEqual([
      "resume-expired",
      "resume-expired",
    ]);
  });

  it("negative control: a gap reason that is not a string drops the frame", async () => {
    const { live } = await client();
    const gaps: JobsApiGapMessage[] = [];
    live.subscribe(["queue/a"], { onGap: (gap) => gaps.push(gap) });
    await settle();
    FakeSocket.last.receiveJson({
      type: "gap",
      epoch: "e1",
      fromSeq: 3,
      toSeq: 9,
      reason: 7,
    });
    expect(gaps).toEqual([]);
  });

  it("a mode and an event source it does not know are read as both and local: the hello is taken and the client goes live", async () => {
    const { live } = await client({
      ...hello(),
      mode: "a-mode-from-later",
      events: "a-source-from-later",
    });
    expect(live.snapshot().state).toBe("live");
  });

  it("negative control: a mode that is not a string drops the hello, and the client does not go live", async () => {
    const { live } = await client({ ...hello(), mode: 3 });
    expect(live.snapshot().state).not.toBe("live");
  });
});
