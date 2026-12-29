import { afterEach, describe, expect, it } from "bun:test";
import type { DatagramLink } from "../../lib/remote/protocol/datagram";
import type { FrameMessage } from "../../lib/remote/protocol/frame";
import type { LossProfile } from "../helpers/lossyDatagrams";
import { subtleHmacSha256, utf8 } from "../../lib/remote/mac";
import { newConnId } from "../../lib/remote/protocol/datagram";
import { createFrameNonce, sessionId } from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { lossSeed, lossyWire } from "../helpers/lossyDatagrams";
import { waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";

/**
 * The reliability layer of a datagram channel, between two channels over an
 * in-process network that drops, repeats and reorders datagrams (seeded,
 * the seed printed): every sequenced message arrives once and in order,
 * large ones cut into fragments; class U messages go unsequenced and are
 * never sent again; a fragment never acknowledged ends the session; and the
 * padded hello is sent again until answered. The timings are shortened.
 */

const KEY = utf8(SECRET);
const TIMING = {
  rtoInitialMs: 40,
  rtoMinMs: 20,
  rtoMaxMs: 160,
  maxRetransmits: 8,
  helloRetryMs: [30, 60, 120],
  reassemblyMs: 3000,
};

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) {
    dispose();
  }
});

/** Two sealed datagram channels over a lossy wire, what each received, and how each link failed. */
async function pair(
  profile: LossProfile,
  seed: number,
  window = 32,
  timing: typeof TIMING = TIMING,
) {
  const wire = lossyWire(profile, seed);
  const connId = newConnId();
  const failed = { g: [] as string[], e: [] as string[] };
  const link = (side: "g" | "e"): DatagramLink => ({
    connId,
    maxDatagramBytes: 1200,
    maxMessageBytes: 64 * 1024,
    window,
    fail: (reason) => failed[side].push(reason),
    timing,
  });
  const make = (role: "g" | "e") =>
    new SessionChannel({
      role,
      keys: [KEY],
      mac: subtleHmacSha256,
      encoding: "binary",
      ackDelayMs: 10,
      send: async (frame) => {
        (role === "g" ? wire.toB : wire.toA).send(frame);
      },
      datagram: link(role),
    });
  const g = make("g");
  const e = make("e");
  disposers.push(
    () => g.dispose(),
    () => e.dispose(),
  );
  const sid = sessionId(createFrameNonce(), createFrameNonce());
  await g.begin(sid, true);
  await e.begin(sid, true);
  const got = { g: [] as FrameMessage[], e: [] as FrameMessage[] };
  const fatal: string[] = [];
  const reader =
    (channel: SessionChannel, into: FrameMessage[]) =>
    async (datagram: Uint8Array) => {
      const receipt = await channel.receive(datagram);
      if (receipt.kind === "message") {
        into.push(receipt.message);
      } else if (receipt.kind === "messages") {
        into.push(...receipt.messages);
      } else if (receipt.kind === "fatal") {
        fatal.push(`${receipt.code}: ${receipt.detail}`);
      }
    };
  wire.onB(reader(e, got.e));
  wire.onA(reader(g, got.g));
  return { wire, g, e, got, failed, fatal };
}

/** `count` log messages, numbered, with a body of `bytes` bytes. */
function logs(count: number, bytes = 20): FrameMessage[] {
  return Array.from({ length: count }, (_, index) => ({
    op: "log",
    n: index,
    text: "x".repeat(bytes),
  }));
}

describe("a datagram channel", () => {
  it("delivers in order on a clean path, and acknowledges everything", async () => {
    const { g, e, got, fatal } = await pair({}, 1);
    for (const message of logs(50)) {
      void g.send(message);
    }
    await waitFor(() => got.e.length === 50, { timeout: 5000 });
    expect(got.e.map((message) => message.n)).toEqual([
      ...Array.from({ length: 50 }).keys(),
    ]);
    await waitFor(() => g.outboxBytes === 0, { timeout: 5000 });
    expect(g.acknowledged).toBe(50);
    expect(e.delivered).toBe(50);
    expect(fatal).toEqual([]);
  });

  it("cuts a large message into fragments, each its own seq, and joins them", async () => {
    const { g, got, fatal } = await pair({}, 2);
    const big = { op: "result", data: "y".repeat(40_000) };
    await g.send(big);
    await g.send({ op: "log", after: true });
    await waitFor(() => got.e.length === 2, { timeout: 5000 });
    expect(got.e[0]).toEqual(big);
    expect(got.e[1]).toEqual({ op: "log", after: true });
    // 40,000 bytes of JSON at 1,136 bytes a fragment: 36 seqs, then one.
    expect(g.sent).toBe(Math.ceil(40_014 / 1136) + 1);
    expect(fatal).toEqual([]);
  });

  it("refuses a message over maxMessageBytes before sending any of it", async () => {
    const { g } = await pair({}, 3);
    await expect(
      g.send({ op: "result", data: "z".repeat(70 * 1024) }),
    ).rejects.toThrow("this datagram session carries at most 65536");
    expect(g.sent).toBe(0);
  });

  it("delivers every message once, in order, through loss, repeats and reordering", async () => {
    const seed = lossSeed("datagram channel loss");
    const { wire, g, e, got, failed, fatal } = await pair(
      { loss: 0.2, duplicate: 0.1, reorder: 0.15 },
      seed,
    );
    const sent = [
      ...logs(120),
      { op: "result", data: "q".repeat(20_000) },
      ...logs(30, 200),
    ];
    for (const message of sent) {
      void g.send(message);
    }
    for (const message of logs(40)) {
      void e.send(message);
    }
    await waitFor(() => got.e.length === sent.length && got.g.length === 40, {
      timeout: 20_000,
      message: () =>
        `seed ${seed}: ${got.e.length}/${sent.length} and ${got.g.length}/40 arrived`,
    });
    expect(got.e).toEqual(sent);
    expect(got.g).toEqual(logs(40));
    expect(wire.toB.counts.dropped).toBeGreaterThan(0);
    expect(wire.toB.counts.duplicated).toBeGreaterThan(0);
    expect(wire.toB.counts.reordered).toBeGreaterThan(0);
    expect(failed).toEqual({ g: [], e: [] });
    expect(fatal).toEqual([]);
  }, 30_000);

  it("sends heartbeats unsequenced, delivered once each, and never again when lost", async () => {
    const seed = lossSeed("datagram channel class U");
    const { wire, g, got, fatal } = await pair({ duplicate: 1 }, seed);
    for (let index = 0; index < 10; index++) {
      await g.send({ op: "heartbeat", n: index });
    }
    await waitFor(() => got.e.length === 10, { timeout: 5000 });
    await Bun.sleep(50);
    // Every datagram was repeated, and each heartbeat delivered once.
    expect(got.e.map((message) => message.n)).toEqual([
      ...Array.from({ length: 10 }).keys(),
    ]);
    expect(g.sent).toBe(0);
    expect(wire.toB.counts.duplicated).toBe(10);
    // Lost ones stay lost: nothing holds them for a retransmission.
    wire.toB.cut = true;
    await g.send({ op: "heartbeat", n: 99 });
    wire.toB.cut = false;
    await Bun.sleep(300);
    expect(got.e).toHaveLength(10);
    expect(fatal).toEqual([]);
  });

  it("sends a heartbeat too large for one datagram sequenced instead", async () => {
    const { g, got } = await pair({}, 4);
    await g.send({ op: "progress", value: "p".repeat(3000) });
    await waitFor(() => got.e.length === 1, { timeout: 5000 });
    expect(g.sent).toBe(3);
  });

  it("gives the session up when a fragment is never acknowledged", async () => {
    const { wire, g, failed } = await pair({}, 5);
    wire.toB.cut = true;
    void g.send({ op: "log", lost: true });
    await waitFor(() => failed.g.length > 0, { timeout: 5000 });
    expect(failed.g[0]).toBe("frame 1 was sent 9 times and never acknowledged");
    // Sent once, then 8 times again.
    expect(wire.toB.counts.sent).toBe(9);
  });

  it("holds the window: no more than it in flight before an acknowledgement", async () => {
    // A retransmission timeout far beyond the test, so every datagram
    // counted is a new frame, not one sent again.
    const { wire, g } = await pair({}, 6, 8, {
      ...TIMING,
      rtoInitialMs: 10_000,
      rtoMaxMs: 10_000,
    });
    wire.toA.cut = true;
    for (const message of logs(40)) {
      void g.send(message);
    }
    // Eight sent, the rest waiting: waited for, since sealing is async and
    // a loaded machine takes longer than a fixed sleep; then a while longer
    // with nothing acknowledged sends no ninth.
    await waitFor(() => wire.toB.counts.sent >= 8, { timeout: 5000 });
    await Bun.sleep(100);
    expect(wire.toB.counts.sent).toBe(8);
    wire.toA.cut = false;
  });

  it("drops a datagram of another connection, or one that does not open, without a word", async () => {
    const { g, e, got, fatal } = await pair({}, 7);
    const other = await pair({}, 8);
    const sentFrames: Uint8Array[] = [];
    const tap = new SessionChannel({
      role: "g",
      keys: [utf8("another-secret-0123456789abcdef")],
      mac: subtleHmacSha256,
      encoding: "binary",
      send: async (frame) => {
        sentFrames.push(frame);
      },
      datagram: {
        connId: newConnId(),
        maxDatagramBytes: 1200,
        maxMessageBytes: 65536,
        window: 32,
        fail: () => {},
      },
    });
    disposers.push(() => tap.dispose());
    await tap.begin(sessionId(createFrameNonce(), createFrameNonce()), true);
    await tap.send({ op: "log", forged: true });
    for (const frame of sentFrames) {
      expect((await e.receive(frame)).kind).toBe("drop");
    }
    expect(e.droppedDatagrams).toBe(sentFrames.length);
    expect(got.e).toEqual([]);
    await g.send({ op: "log", real: true });
    await waitFor(() => got.e.length === 1, { timeout: 5000 });
    expect(fatal).toEqual([]);
    expect(other.fatal).toEqual([]);
  });
});

describe("a datagram handshake", () => {
  it("pads the hello to 1,200 bytes and sends it again at each interval until a welcome verifies", async () => {
    const sent: Uint8Array[] = [];
    const connId = newConnId();
    const channel = new SessionChannel({
      role: "g",
      keys: [KEY],
      mac: subtleHmacSha256,
      encoding: "binary",
      send: async (frame) => {
        sent.push(frame);
      },
      datagram: {
        connId,
        maxDatagramBytes: 1200,
        maxMessageBytes: 65536,
        window: 32,
        fail: () => {},
        timing: TIMING,
      },
    });
    disposers.push(() => channel.dispose());
    const nonce = createFrameNonce();
    await channel.handshake({ op: "hello", nonce, role: "gateway" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.length).toBe(1200);
    expect([...sent[0]!.subarray(4, 12)]).toEqual([...connId]);
    await waitFor(() => sent.length === 4, { timeout: 2000 });
    // The same bytes each time: the same nonce, which is answered once.
    for (const again of sent) {
      expect(again).toEqual(sent[0]!);
    }
    await Bun.sleep(300);
    expect(sent).toHaveLength(4);
  });

  it("refuses a welcome larger than the hello it answers", async () => {
    const channel = new SessionChannel({
      role: "e",
      keys: [KEY],
      mac: subtleHmacSha256,
      encoding: "binary",
      send: async () => {},
      datagram: {
        connId: newConnId(),
        maxDatagramBytes: 1452,
        maxMessageBytes: 65536,
        window: 32,
        helloBytes: 1200,
        fail: () => {},
      },
    });
    disposers.push(() => channel.dispose());
    await expect(
      channel.handshake(
        { op: "welcome", nonce: createFrameNonce(), names: "n".repeat(1300) },
        createFrameNonce(),
      ),
    ).rejects.toThrow("a datagram answering a hello may be at most 1200");
    // The control: one that fits goes.
    await expect(
      channel.handshake(
        { op: "welcome", nonce: createFrameNonce() },
        createFrameNonce(),
      ),
    ).resolves.toBeUndefined();
  });
});
