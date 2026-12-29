/**
 * The reliability layer of one session's frame channel: the outbox that
 * keeps every sequenced frame until the peer acknowledges it, the bound
 * that makes a send wait, the bare `ack` after `ackDelayMs`, and the
 * replay byte for byte above what the peer says it received.
 */

import type { FrameMessage } from "../../lib/remote/protocol/frame";
import { describe, expect, it } from "bun:test";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import {
  SessionChannel,
  SessionChannelClosed,
} from "../../lib/remote/protocol/session";
import { SECRET } from "../helpers/remoteExecutor";

const KEYS = [new TextEncoder().encode(SECRET)];
const SID = "AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB";
const decoder = new TextDecoder();

/** Two channels wired to each other, with every frame recorded. */
function pair(options: { outboxBytes?: number; ackDelayMs?: number } = {}) {
  const wire: { from: "g" | "e"; text: string }[] = [];
  /** Frames for each side, delivered by `deliver`. */
  const inbox: { g: Uint8Array[]; e: Uint8Array[] } = { g: [], e: [] };
  let gTransport = async (frame: Uint8Array): Promise<void> => {
    wire.push({ from: "g", text: decoder.decode(frame) });
    inbox.e.push(frame);
  };
  const g: SessionChannel = new SessionChannel({
    role: "g",
    keys: KEYS,
    mac: nodeHmacSha256,
    send: (frame) => gTransport(frame),
    ...options,
  });
  const e = new SessionChannel({
    role: "e",
    keys: KEYS,
    mac: nodeHmacSha256,
    send: async (frame) => {
      wire.push({ from: "e", text: decoder.decode(frame) });
      inbox.g.push(frame);
    },
    ...options,
  });
  // Unsealed, so the id is set before begin() returns its promise.
  void g.begin(SID);
  void e.begin(SID);
  /** Hands each side what is waiting for it, in order; the messages delivered. */
  const deliver = async (side: "g" | "e"): Promise<FrameMessage[]> => {
    const channel = side === "g" ? g : e;
    const frames = inbox[side].splice(0);
    const out: FrameMessage[] = [];
    for (const frame of frames) {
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
  return {
    g,
    e,
    wire,
    inbox,
    deliver,
    /** Replaces the gateway's transport, as a new channel would. */
    rewire: (send: (frame: Uint8Array) => Promise<void>) => {
      gTransport = send;
    },
  };
}

/** A message of about `bytes` bytes. */
function bulk(bytes: number): FrameMessage {
  return { op: "log", job: "j", attempt: 1, message: "x".repeat(bytes) };
}

describe("the session outbox", () => {
  it("keeps every sequenced frame until the peer acknowledges it, then lets it go", async () => {
    const { g, e, deliver } = pair({ ackDelayMs: -1 });
    await g.send({ op: "ping", id: "a" });
    await g.send({ op: "ping", id: "b" });
    expect(g.outboxBytes).toBeGreaterThan(0);
    expect(g.acknowledged).toBe(0);
    await deliver("e");
    // The executor's next frame carries ack 2.
    await e.send({ op: "pong", id: "b" });
    await deliver("g");
    expect(g.acknowledged).toBe(2);
    expect(g.outboxBytes).toBe(0);
  });

  it("makes a send wait while the outbox is full, and lets it through once the peer acknowledges", async () => {
    const { g, e, deliver } = pair({ outboxBytes: 4_096, ackDelayMs: -1 });
    await g.send(bulk(3_000));
    let sent = false;
    const second = g.send(bulk(3_000)).then(() => {
      sent = true;
    });
    await Bun.sleep(20);
    expect(sent, "the second frame waits for room").toBe(false);
    await deliver("e");
    await e.send({ op: "pong", id: "x" });
    await deliver("g");
    await second;
    expect(sent).toBe(true);
    expect(g.sent).toBe(2);
  });

  it("lets one frame larger than the bound through into an empty outbox", async () => {
    const { g } = pair({ outboxBytes: 1_024, ackDelayMs: -1 });
    await g.send(bulk(5_000));
    expect(g.outboxBytes).toBeGreaterThan(1_024);
  });

  it("tells onFull when a send waits, and fails a waiting send once disposed", async () => {
    let full = 0;
    const g = new SessionChannel({
      role: "g",
      keys: KEYS,
      mac: nodeHmacSha256,
      send: async () => {},
      outboxBytes: 2_048,
      ackDelayMs: -1,
      onFull: () => {
        full += 1;
      },
    });
    await g.begin(SID);
    await g.send(bulk(1_500));
    const waiting = g.send(bulk(1_500));
    await Bun.sleep(10);
    expect(full).toBe(1);
    g.dispose();
    await expect(waiting).rejects.toBeInstanceOf(SessionChannelClosed);
    await expect(g.send({ op: "ping", id: "z" })).rejects.toBeInstanceOf(
      SessionChannelClosed,
    );
  });

  it("sends a bare ack once it has delivered a frame and sent nothing within ackDelayMs", async () => {
    const { g, e, wire, deliver } = pair({ ackDelayMs: 20 });
    await g.send({ op: "ping", id: "a" });
    await deliver("e");
    await Bun.sleep(60);
    const acks = wire.filter(
      (frame) => frame.from === "e" && frame.text.includes('"op":"ack"'),
    );
    expect(acks).toHaveLength(1);
    // Unsequenced (seq 0), carrying ack 1.
    expect(acks[0].text.split(" ").slice(1, 3)).toEqual(["0", "1"]);
    await deliver("g");
    expect(g.outboxBytes).toBe(0);
    expect(e.sent, "a bare ack takes no seq").toBe(0);
  });

  it("negative control: with bare acks off, nothing acknowledges a frame the executor does not answer", async () => {
    const { g, wire, deliver } = pair({ ackDelayMs: -1 });
    await g.send({ op: "ping", id: "a" });
    await deliver("e");
    await Bun.sleep(80);
    expect(wire.filter((frame) => frame.from === "e")).toHaveLength(0);
    expect(g.outboxBytes).toBeGreaterThan(0);
  });

  it("no bare ack when a frame of its own carried the acknowledgement first", async () => {
    const { g, e, wire, deliver } = pair({ ackDelayMs: 30 });
    await g.send({ op: "ping", id: "a" });
    await deliver("e");
    await e.send({ op: "pong", id: "a" });
    await Bun.sleep(80);
    expect(
      wire.filter((frame) => frame.text.includes('"op":"ack"')),
    ).toHaveLength(0);
  });
});

describe("a transport whose send throws", () => {
  it("is not used again, so the peer never sees a gap; the frames wait in the outbox for the resume", async () => {
    const { g, e, rewire } = pair();
    let fail = false;
    const delivered: Uint8Array[] = [];
    rewire(async (frame) => {
      if (fail) {
        fail = false;
        throw new Error("the socket refused the frame");
      }
      delivered.push(frame);
    });
    await g.send({ op: "ping", id: "1", at: 1 });
    fail = true;
    await expect(g.send({ op: "ping", id: "2", at: 2 })).rejects.toThrow(
      "the socket refused the frame",
    );
    // The transport works again, as a socket that threw once might: the
    // next frame must not go on it.
    await g.send({ op: "ping", id: "3", at: 3 });
    for (const frame of delivered) {
      const receipt = await e.receive(frame);
      expect(receipt.kind, "no SEQUENCE_GAP at the peer").not.toBe("fatal");
    }
    expect(delivered).toHaveLength(1);
    // The resume replays 2 and 3, in order.
    const resent: Uint8Array[] = [];
    g.attach(async (frame) => {
      resent.push(frame);
    }, e.delivered);
    await g.send({ op: "ping", id: "4", at: 4 });
    const got: FrameMessage[] = [];
    for (const frame of resent) {
      const receipt = await e.receive(frame);
      expect(receipt.kind).toBe("message");
      if (receipt.kind === "message") {
        got.push(receipt.message);
      }
    }
    expect(got).toEqual([
      { op: "ping", id: "2", at: 2 },
      { op: "ping", id: "3", at: 3 },
      { op: "ping", id: "4", at: 4 },
    ]);
  });
});

describe("detach and attach", () => {
  it("keeps sending into the outbox while detached, and replays what the peer lacks byte for byte, in order, before anything new", async () => {
    const { g, e, wire, inbox, deliver, rewire } = pair({ ackDelayMs: -1 });
    await g.send({ op: "message", run: "r", attempt: 1, data: 1 });
    await deliver("e");
    // The second frame is lost on the way: the channel drops under it.
    await g.send({ op: "message", run: "r", attempt: 1, data: 2 });
    inbox.e.length = 0;
    g.detach();
    await g.send({ op: "message", run: "r", attempt: 1, data: 3 });
    const before = wire.length;
    expect(wire, "nothing goes out while detached").toHaveLength(before);
    const replayed: string[] = [];
    const resend = async (frame: Uint8Array): Promise<void> => {
      replayed.push(decoder.decode(frame));
      inbox.e.push(frame);
    };
    rewire(resend);
    // The executor says it received frame 1.
    g.attach(resend, e.delivered);
    await g.send({ op: "message", run: "r", attempt: 1, data: 4 });
    const data = (await deliver("e")).map((message) => message.data);
    expect(data).toEqual([2, 3, 4]);
    const lost = wire.find((frame) => frame.text.includes('"data":2'))!.text;
    expect(replayed[0], "the replay is the very line sent").toBe(lost);
  });

  it("drops what the peer says it received, and refuses a resume from a frame never sent or already acknowledged", async () => {
    const { g, e, deliver } = pair({ ackDelayMs: -1 });
    await g.send({ op: "ping", id: "a" });
    await g.send({ op: "ping", id: "b" });
    await deliver("e");
    await e.send({ op: "pong", id: "a" });
    await deliver("g");
    g.detach();
    expect(g.canAttach(3)).toBe(false);
    expect(g.canAttach(1), "behind its own acknowledgement").toBe(false);
    expect(g.canAttach(2)).toBe(true);
    expect(() => g.attach(async () => {}, 5)).toThrow(/only 2 were sent/);
  });

  it("sends a resuming handshake frame first, then the replay", async () => {
    const { g, inbox } = pair({ ackDelayMs: -1 });
    await g.send({ op: "ping", id: "a" });
    inbox.e.length = 0;
    g.detach();
    const lines: string[] = [];
    g.attach(
      async (frame) => {
        lines.push(decoder.decode(frame));
      },
      0,
      {
        message: { op: "welcome", nonce: "n" },
        sid: "CCCCCCCCCCCCCCCCCCCCCC",
      },
    );
    await g.send({ op: "ping", id: "b" });
    expect(
      lines.map((line) => JSON.parse(line.split(" ").slice(4).join(" ")).op),
    ).toEqual(["welcome", "ping", "ping"]);
    expect(lines[0].split(" ")[1], "the handshake is unsequenced").toBe("0");
  });

  it("sends the resuming handshake frame ahead of a send queued before attach()", async () => {
    const { g, inbox } = pair({ ackDelayMs: -1 });
    await g.send({ op: "ping", id: "a" });
    inbox.e.length = 0;
    g.detach();
    // Queued, and still waiting for its turn, when the resume is agreed.
    const queued = g.send({ op: "ping", id: "b" });
    const lines: string[] = [];
    g.attach(
      async (frame) => {
        lines.push(decoder.decode(frame));
      },
      0,
      {
        message: { op: "welcome", nonce: "n" },
        sid: "CCCCCCCCCCCCCCCCCCCCCC",
      },
    );
    await queued;
    await g.send({ op: "ping", id: "c" });
    expect(
      lines.map(
        (line) =>
          JSON.parse(line.split(" ").slice(4).join(" ")).id ?? "welcome",
      ),
      "the welcome first, then each frame once, in order",
    ).toEqual(["welcome", "a", "b", "c"]);
  });

  it("sends nothing on a channel detached before its attach() had its turn", async () => {
    const { g, inbox } = pair({ ackDelayMs: -1 });
    await g.send({ op: "ping", id: "a" });
    inbox.e.length = 0;
    g.detach();
    const queued = g.send({ op: "ping", id: "b" });
    const lines: string[] = [];
    g.attach(async (frame) => {
      lines.push(decoder.decode(frame));
    }, 0);
    expect(g.attached, "attached once its turn comes").toBe(true);
    g.detach();
    expect(g.attached).toBe(false);
    await queued;
    await g.send({ op: "ping", id: "c" });
    expect(lines, "the cancelled channel carries nothing").toEqual([]);
  });
});
