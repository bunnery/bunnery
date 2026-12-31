/**
 * The reliability layer over binary frames: a frame's packet number is
 * taken when it reaches the wire, so packet numbers rise in wire order
 * whatever overtakes what (a bare `ack` passing a send that waits for room,
 * a resuming `welcome` ahead of the frames it replays), a replay is the
 * same payload under a new packet number and sealed again (after a cut,
 * or after a transport's send threw), and a frame copied off the wire
 * before a cut is refused after it.
 */

import type { FrameMessage } from "../../lib/remote/protocol/frame";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "bun:test";
import { nodeAesGcm } from "../../lib/remote/host/aead";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import {
  FLAG_HANDSHAKE,
  FLAG_SEALED,
  parseBinaryFrame,
} from "../../lib/remote/protocol/binary";
import { createFrameNonce, sessionId } from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { SECRET } from "../helpers/remoteExecutor";

const KEYS = [new TextEncoder().encode(SECRET)];
const SID = sessionId(createFrameNonce(), createFrameNonce());

/** One frame on the wire: who sent it, its packet number and flags, and its bytes. */
interface WireFrame {
  from: "g" | "e";
  pn: number;
  flags: number;
  bytes: Uint8Array;
}

/** A frame's header fields. */
function header(bytes: Uint8Array): { pn: number; flags: number } {
  const parsed = parseBinaryFrame(bytes);
  if (!parsed.ok) {
    throw new Error(parsed.detail);
  }
  return { pn: parsed.frame.header.pn, flags: parsed.frame.header.flags };
}

/** Two binary channels wired to each other, every frame recorded. */
async function pair(options: {
  seal: boolean;
  outboxBytes?: number;
  ackDelayMs?: number;
}) {
  const wire: WireFrame[] = [];
  const inbox: { g: Uint8Array[]; e: Uint8Array[] } = { g: [], e: [] };
  const record =
    (from: "g" | "e") =>
    async (bytes: Uint8Array): Promise<void> => {
      wire.push({ from, ...header(bytes), bytes });
      inbox[from === "g" ? "e" : "g"].push(bytes);
    };
  const common = {
    keys: KEYS,
    mac: nodeHmacSha256,
    aesGcm: nodeAesGcm,
    encoding: "binary" as const,
    ...(options.outboxBytes === undefined
      ? {}
      : { outboxBytes: options.outboxBytes }),
    ...(options.ackDelayMs === undefined
      ? {}
      : { ackDelayMs: options.ackDelayMs }),
  };
  const g = new SessionChannel({ role: "g", send: record("g"), ...common });
  const e = new SessionChannel({ role: "e", send: record("e"), ...common });
  await g.begin(SID, options.seal);
  await e.begin(SID, options.seal);
  /** Hands `side` what waits for it, in order; the messages, or throws on a fatal frame. */
  const deliver = async (side: "g" | "e"): Promise<FrameMessage[]> => {
    const channel = side === "g" ? g : e;
    const out: FrameMessage[] = [];
    for (const frame of inbox[side].splice(0)) {
      const receipt = await channel.receive(frame);
      if (receipt.kind === "fatal") {
        throw new Error(`${receipt.code}: ${receipt.detail}`);
      }
      if (receipt.kind === "message") {
        out.push(receipt.message);
      }
    }
    return out;
  };
  return { g, e, wire, inbox, record, deliver };
}

/** A message of about `bytes` bytes. */
function bulk(bytes: number, n = 0): FrameMessage {
  return { op: "log", job: "j", attempt: 1, n, message: "x".repeat(bytes) };
}

/** Lets timers of 0 ms and pending microtasks run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await Bun.sleep(5);
  }
}

/** Each side's packet numbers, in wire order. */
function pns(wire: WireFrame[], from: "g" | "e"): number[] {
  return wire.filter((frame) => frame.from === from).map((frame) => frame.pn);
}

/** Whether the numbers rise strictly. */
function rising(values: number[]): boolean {
  return values.every((value, i) => i === 0 || value > values[i - 1]!);
}

for (const seal of [true, false]) {
  describe(`binary frames, ${seal ? "sealed" : "MAC'd"}`, () => {
    it("keeps packet numbers rising when a bare ack overtakes a send waiting for room", async () => {
      const { g, e, wire, deliver } = await pair({
        seal,
        outboxBytes: 1_000,
        ackDelayMs: 0,
      });
      await g.send(bulk(600, 1));
      // The outbox holds the first: the second waits for room.
      const waiting = g.send(bulk(600, 2));
      // A frame from the executor makes the gateway owe it an ack, which
      // goes out at once, ahead of the waiting send.
      await e.send({ op: "heartbeat", running: [], at: 1 } as FrameMessage);
      expect(await deliver("g")).toHaveLength(1);
      await settle();
      expect(
        wire.filter((frame) => frame.from === "g").length,
        "the first frame and the bare ack",
      ).toBe(2);
      // The executor takes both and acknowledges the first, freeing room.
      expect(await deliver("e")).toHaveLength(1);
      await settle();
      await deliver("g");
      await waiting;
      await settle();
      // The second frame came after the bare ack: it must still be accepted.
      expect(await deliver("e")).toEqual([bulk(600, 2)]);
      expect(rising(pns(wire, "g"))).toBe(true);
      expect(g.outboxBytes).toBeGreaterThan(0);
    });

    it("replays after a cut under new packet numbers, behind the resuming welcome", async () => {
      const { g, e, wire, inbox, record, deliver } = await pair({
        seal,
        ackDelayMs: -1,
      });
      for (let n = 1; n <= 3; n++) {
        await e.send(bulk(10, n));
      }
      // The gateway receives the first; the cut loses the other two.
      const first = inbox.g.shift()!;
      expect((await g.receive(first)).kind).toBe("message");
      const lost = inbox.g.splice(0);
      expect(lost).toHaveLength(2);
      e.detach();
      g.detach();
      // Sent while detached: into the outbox only.
      await e.send(bulk(10, 4));
      const before = Math.max(...pns(wire, "e"));
      // A new channel: the executor answers the hello with a welcome, then
      // replays what the gateway lacks.
      const hello = createFrameNonce();
      e.attach(record("e"), g.delivered, {
        message: {
          op: "welcome",
          v: 1,
          protocol: 1,
          role: "executor",
          nonce: createFrameNonce(),
          resumed: { sid: SID, received: e.delivered },
          at: 2,
        } as FrameMessage,
        sid: hello,
      });
      g.attach(record("g"), e.delivered);
      await settle();
      const after = wire.filter(
        (frame) => frame.from === "e" && frame.pn > before,
      );
      expect(after).toHaveLength(4);
      expect(after.every((frame) => frame.pn > before)).toBe(true);
      // The welcome is MAC'd, under the hello's nonce, and is first.
      const welcome = inbox.g.shift()!;
      const opening = new SessionChannel({
        role: "g",
        keys: KEYS,
        mac: nodeHmacSha256,
        encoding: "binary",
        send: async () => {},
      });
      const opened = await opening.receiveHandshake(welcome, hello);
      expect(opened.ok).toBe(true);
      expect(after[0]!.flags & FLAG_SEALED).toBe(0);
      for (const frame of after.slice(1)) {
        expect((frame.flags & FLAG_SEALED) !== 0).toBe(seal);
      }
      // The replay of the lost frames is not their bytes: a new pn, so a
      // new nonce under the same key when sealed.
      expect(
        after
          .slice(1, 3)
          .map((frame) => Buffer.from(frame.bytes).toString("hex")),
      ).not.toEqual(lost.map((bytes) => Buffer.from(bytes).toString("hex")));
      expect(await deliver("g")).toEqual([
        bulk(10, 2),
        bulk(10, 3),
        bulk(10, 4),
      ]);
      expect(rising(pns(wire, "e"))).toBe(true);
    });

    it("stops using a transport whose send threw, so the peer sees no gap, and the resume replays in order", async () => {
      const { e } = await pair({ seal, ackDelayMs: -1 });
      let fail = false;
      const delivered: Uint8Array[] = [];
      const g = new SessionChannel({
        role: "g",
        keys: KEYS,
        mac: nodeHmacSha256,
        aesGcm: nodeAesGcm,
        encoding: "binary",
        ackDelayMs: -1,
        send: async (bytes) => {
          if (fail) {
            fail = false;
            throw new Error("the socket refused the frame");
          }
          delivered.push(bytes);
        },
      });
      await g.begin(SID, seal);
      await g.send(bulk(10, 1));
      fail = true;
      await expect(g.send(bulk(10, 2))).rejects.toThrow(
        "the socket refused the frame",
      );
      // The transport works again: the next frame must not go on it.
      await g.send(bulk(10, 3));
      expect(delivered).toHaveLength(1);
      for (const frame of delivered) {
        expect((await e.receive(frame)).kind, "no SEQUENCE_GAP").toBe(
          "message",
        );
      }
      const resent: Uint8Array[] = [];
      g.attach(async (bytes) => {
        resent.push(bytes);
      }, e.delivered);
      await g.send(bulk(10, 4));
      const got: FrameMessage[] = [];
      for (const frame of resent) {
        const receipt = await e.receive(frame);
        expect(receipt.kind).toBe("message");
        if (receipt.kind === "message") {
          got.push(receipt.message);
        }
      }
      expect(got).toEqual([bulk(10, 2), bulk(10, 3), bulk(10, 4)]);
    });

    it("sends the resuming welcome ahead of a send queued before attach()", async () => {
      const { e, inbox, wire, record, deliver } = await pair({
        seal,
        ackDelayMs: -1,
      });
      await e.send(bulk(10, 1));
      inbox.g.length = 0;
      e.detach();
      // Queued while detached, its turn not yet come, when the resume is agreed.
      const queued = e.send(bulk(10, 2));
      const before = wire.length;
      e.attach(record("e"), 0, {
        message: {
          op: "welcome",
          v: 1,
          protocol: 1,
          role: "executor",
          nonce: createFrameNonce(),
          resumed: { sid: SID, received: e.delivered },
          at: 2,
        } as FrameMessage,
        sid: createFrameNonce(),
      });
      await queued;
      await settle();
      const after = wire.slice(before).filter((frame) => frame.from === "e");
      expect(after.length).toBe(3);
      expect(
        after[0]!.flags & FLAG_HANDSHAKE,
        "the welcome goes first",
      ).not.toBe(0);
      inbox.g.shift();
      expect(await deliver("g")).toEqual([bulk(10, 1), bulk(10, 2)]);
    });

    it("holds a frame whose send threw and the ones after it, and replays them on the resume under new packet numbers, sealed again", async () => {
      const { g, e, wire, inbox, record, deliver } = await pair({
        seal,
        ackDelayMs: -1,
      });
      // A transport that throws on its second frame and stays open.
      let calls = 0;
      let thrown: Uint8Array | undefined;
      const flaky = record("e");
      e.detach();
      e.attach(async (bytes) => {
        calls += 1;
        if (calls === 2) {
          thrown = bytes;
          throw new Error("the socket refused the write");
        }
        await flaky(bytes);
      }, 0);
      await e.send(bulk(10, 1));
      await expect(e.send(bulk(10, 2))).rejects.toThrow("refused the write");
      // Sent after the throw: held, not sent on the transport that threw.
      await e.send(bulk(10, 3));
      await settle();
      expect(calls, "nothing more on the transport that threw").toBe(2);
      expect(await deliver("g")).toEqual([bulk(10, 1)]);
      const before = Math.max(...pns(wire, "e"));
      const thrownPn = header(thrown!).pn;
      expect(thrownPn).toBeGreaterThan(before);
      // The resume: both sides on a new channel.
      g.detach();
      e.attach(record("e"), g.delivered);
      g.attach(record("g"), e.delivered);
      await settle();
      const replayed = wire.filter(
        (frame) => frame.from === "e" && frame.pn > before,
      );
      expect(replayed).toHaveLength(2);
      // Each under a packet number above the one the throw spent.
      expect(replayed.every((frame) => frame.pn > thrownPn)).toBe(true);
      for (const frame of replayed) {
        expect((frame.flags & FLAG_SEALED) !== 0).toBe(seal);
      }
      expect(Buffer.from(replayed[0]!.bytes).toString("hex")).not.toBe(
        Buffer.from(thrown!).toString("hex"),
      );
      // No gap: the gateway takes 2 then 3.
      expect(inbox.g).toHaveLength(2);
      expect(await deliver("g")).toEqual([bulk(10, 2), bulk(10, 3)]);
      expect(rising(pns(wire, "e"))).toBe(true);
    });

    it("refuses a frame copied off the wire before a cut and sent after it", async () => {
      const { g, e, inbox, record } = await pair({ seal, ackDelayMs: -1 });
      await e.send(bulk(10, 1));
      await e.send(bulk(10, 2));
      expect((await g.receive(inbox.g.shift()!)).kind).toBe("message");
      // The second is lost in the cut, and copied by someone on the way.
      const copied = inbox.g.shift()!;
      e.detach();
      g.detach();
      e.attach(record("e"), g.delivered);
      g.attach(record("g"), e.delivered);
      await settle();
      // The replay arrives first and is taken.
      const replayed = inbox.g.shift()!;
      const taken = await g.receive(replayed);
      expect(taken).toEqual({ kind: "message", message: bulk(10, 2) });
      // The copy, authentic but numbered before the replay, is refused.
      const refused = await g.receive(copied);
      expect(refused.kind).toBe("fatal");
      expect(refused.kind === "fatal" && refused.code).toBe("VALIDATION");
      expect(refused.kind === "fatal" && refused.detail).toContain(
        "replayed or reordered",
      );
    });
  });
}
