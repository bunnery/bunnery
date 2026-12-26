/**
 * The binary frame codec and a binary session channel: round trips, every
 * refusal the codec makes, sealing, packet-number replay, and signing with
 * the key that verified the peer's hello.
 */

import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { ConfigError } from "../../lib/shared/errors";
import { subtleAesGcm, hkdfSha256 } from "../../lib/remote/aead";
import { nodeAesGcm } from "../../lib/remote/host/aead";
import { utf8 } from "../../lib/remote/mac";
import {
  BINARY_HEADER_BYTES,
  decodeBinaryFrame,
  encodeBinaryFrame,
  encodeBinaryPayload,
  FLAG_HANDSHAKE,
  FLAG_RESET,
  FLAG_SEQUENCED,
  openBinaryFrame,
  parseBinaryFrame,
  sessionCiphers,
  writeBinaryHeader,
} from "../../lib/remote/protocol/binary";
import {
  createFrameNonce,
  HELLO_SID,
  nonceFromBase64Url,
  sessionId,
} from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";

const KEY = utf8("binary-frame-test-secret-32-bytes!!");
const OLD = utf8("binary-frame-test-old-secret-32-bytes");
const SID = sessionId(createFrameNonce(), createFrameNonce());

describe("the binary codec", () => {
  test("a frame round-trips, its header as written", async () => {
    const frame = await encodeBinaryFrame(
      { op: "ping", id: "p" },
      { pn: 7, seq: 3, ack: 2 },
      { sid: SID, dir: "g", key: KEY },
    );
    expect(frame[3]).toBe(FLAG_SEQUENCED);
    const decoded = await decodeBinaryFrame(frame, {
      sid: SID,
      dir: "g",
      keys: [KEY],
    });
    expect(decoded.ok && decoded.frame).toMatchObject({
      pn: 7,
      seq: 3,
      ack: 2,
      message: { op: "ping", id: "p" },
      keyIndex: 0,
    });
  });

  test("any key of a rotation verifies, and says which", async () => {
    const frame = await encodeBinaryFrame(
      { op: "ack" },
      { pn: 1, seq: 0, ack: 4 },
      { sid: SID, dir: "e", key: OLD },
    );
    const decoded = await decodeBinaryFrame(frame, {
      sid: SID,
      dir: "e",
      keys: [KEY, OLD],
    });
    expect(decoded.ok && decoded.frame.keyIndex).toBe(1);
  });

  test("handshake frames carry HANDSHAKE and are never sealed", async () => {
    const hello = await encodeBinaryFrame(
      { op: "hello", nonce: createFrameNonce(), t: 1 },
      { pn: 0, seq: 0, ack: 0 },
      { sid: HELLO_SID, dir: "g", key: KEY },
    );
    expect(hello[3]).toBe(FLAG_HANDSHAKE);
    const ciphers = await sessionCiphers(KEY, SID, "g");
    await expect(
      encodeBinaryFrame(
        { op: "hello" },
        { pn: 0, seq: 0, ack: 0 },
        { sid: HELLO_SID, dir: "g", key: KEY, cipher: ciphers.send },
      ),
    ).rejects.toThrow(ConfigError);
  });

  test("the encoder refuses what could only be a bug here", async () => {
    const keying = { sid: SID, dir: "g" as const, key: KEY };
    for (const [message, fields] of [
      [{ op: "ping" }, { pn: 1, seq: 0, ack: 0 }],
      [{ op: "ack" }, { pn: 1, seq: 1, ack: 0 }],
      [{ op: "hello" }, { pn: 0, seq: 0, ack: 0 }],
      [{ op: "ping" }, { pn: -1, seq: 1, ack: 0 }],
      [{ op: "ping" }, { pn: 2 ** 53, seq: 1, ack: 0 }],
    ] as const) {
      await expect(
        encodeBinaryFrame(message, fields, keying),
        JSON.stringify([message, fields]),
      ).rejects.toThrow(ConfigError);
    }
    expect(() => writeBinaryHeader(0x10, { pn: 0, seq: 0, ack: 0 })).toThrow(
      ConfigError,
    );
    expect(() =>
      writeBinaryHeader(0, { pn: 0, seq: 0, ack: 0, fragIndex: 1 }),
    ).toThrow(ConfigError);
  });

  test("the length is checked before anything else", () => {
    const parsed = parseBinaryFrame(new Uint8Array(100), 99);
    expect(parsed.ok ? "ok" : parsed.reason).toBe("too-large");
    const short = parseBinaryFrame(new Uint8Array(BINARY_HEADER_BYTES + 10));
    expect(short.ok ? "ok" : short.reason).toBe("malformed");
  });

  test("a fragment or a reset is refused where whole frames are carried", async () => {
    const payload = utf8('{"op":"ping"}');
    const fragment = await encodeBinaryPayload(
      payload,
      FLAG_SEQUENCED,
      { pn: 1, seq: 1, ack: 0, fragIndex: 0, fragCount: 2 },
      { sid: SID, dir: "g", key: KEY },
    );
    const decoded = await decodeBinaryFrame(fragment, {
      sid: SID,
      dir: "g",
      keys: [KEY],
    });
    expect(decoded.ok ? "ok" : decoded.reason).toBe("context");
    // The fragment itself verifies: reassembly reads it with openBinaryFrame.
    const opened = await openBinaryFrame(fragment, {
      sid: SID,
      dir: "g",
      keys: [KEY],
    });
    expect(opened.ok).toBe(true);
    const reset = await encodeBinaryPayload(
      payload,
      FLAG_RESET,
      { pn: 1, seq: 0, ack: 0 },
      { sid: SID, dir: "g", key: KEY },
    );
    const refused = await decodeBinaryFrame(reset, {
      sid: SID,
      dir: "g",
      keys: [KEY],
    });
    expect(refused.ok ? "ok" : refused.reason).toBe("context");
  });

  test("a payload that is not UTF-8, or not an object with an op, is malformed", async () => {
    for (const payload of [
      new Uint8Array([0xff, 0xfe, 0x7b]),
      utf8("[1,2]"),
      utf8('{"op":1}'),
      utf8("not json"),
    ]) {
      const frame = await encodeBinaryPayload(
        payload,
        FLAG_SEQUENCED,
        { pn: 1, seq: 1, ack: 0 },
        { sid: SID, dir: "g", key: KEY },
      );
      const decoded = await decodeBinaryFrame(frame, {
        sid: SID,
        dir: "g",
        keys: [KEY],
      });
      expect(decoded.ok ? "ok" : decoded.reason).toBe("malformed");
    }
  });

  test("sealed: WebCrypto and node:crypto seal the same bytes and open each other's", async () => {
    const web = await sessionCiphers(KEY, SID, "g", { aesGcm: subtleAesGcm });
    const node = await sessionCiphers(KEY, SID, "g", { aesGcm: nodeAesGcm });
    const fields = { pn: 9, seq: 4, ack: 1 };
    const message = { op: "invoke", id: "i", data: "x".repeat(300) };
    const a = await encodeBinaryFrame(message, fields, {
      sid: SID,
      dir: "g",
      cipher: web.send,
    });
    const b = await encodeBinaryFrame(message, fields, {
      sid: SID,
      dir: "g",
      cipher: node.send,
    });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    // The plaintext is nowhere in the sealed frame.
    expect(Buffer.from(a).includes(Buffer.from("xxxxxxxx"))).toBe(false);
    for (const receiver of [
      await sessionCiphers(KEY, SID, "e", { aesGcm: subtleAesGcm }),
      await sessionCiphers(KEY, SID, "e", { aesGcm: nodeAesGcm }),
    ]) {
      const decoded = await decodeBinaryFrame(a, {
        sid: SID,
        dir: "g",
        keys: [KEY],
        cipher: receiver.receive,
      });
      expect(decoded.ok && decoded.frame.message).toEqual(message);
    }
  });

  test("sealed: another session's keys do not open it", async () => {
    const other = sessionId(createFrameNonce(), createFrameNonce());
    const sender = await sessionCiphers(KEY, SID, "g");
    const frame = await encodeBinaryFrame(
      { op: "ping" },
      { pn: 1, seq: 1, ack: 0 },
      { sid: SID, dir: "g", cipher: sender.send },
    );
    const receiver = await sessionCiphers(KEY, other, "e");
    const decoded = await decodeBinaryFrame(frame, {
      sid: SID,
      dir: "g",
      keys: [KEY],
      cipher: receiver.receive,
    });
    expect(decoded.ok ? "ok" : decoded.reason).toBe("mac");
  });

  test("HKDF matches RFC 5869's test case 1", async () => {
    const okm = await hkdfSha256(
      Uint8Array.fromHex("0b".repeat(22)),
      Uint8Array.fromHex("000102030405060708090a0b0c"),
      Uint8Array.fromHex("f0f1f2f3f4f5f6f7f8f9"),
      32,
    );
    expect(Buffer.from(okm).toString("hex")).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf",
    );
  });

  test("a nonce has one spelling", () => {
    expect(nonceFromBase64Url("q3JtZ2FfZ3c0bE1uUXpXRA")).toHaveLength(16);
    // The last character's unused bits set: the same bytes, refused.
    expect(nonceFromBase64Url("q3JtZ2FfZ3c0bE1uUXpXRB")).toBeUndefined();
    expect(nonceFromBase64Url("short")).toBeUndefined();
  });
});

/** Two binary channels wired to each other through arrays. */
function pair(
  options: { gatewayKeys?: Uint8Array[]; executorKeys?: Uint8Array[] } = {},
) {
  const toExecutor: Uint8Array[] = [];
  const toGateway: Uint8Array[] = [];
  const gateway = new SessionChannel({
    role: "g",
    keys: options.gatewayKeys ?? [KEY],
    mac: (key, message) =>
      new Uint8Array(
        new Bun.CryptoHasher("sha256", key).update(message).digest(),
      ),
    encoding: "binary",
    send: async (frame) => {
      toExecutor.push(frame);
    },
  });
  const executor = new SessionChannel({
    role: "e",
    keys: options.executorKeys ?? [KEY],
    mac: (key, message) =>
      new Uint8Array(
        new Bun.CryptoHasher("sha256", key).update(message).digest(),
      ),
    encoding: "binary",
    send: async (frame) => {
      toGateway.push(frame);
    },
  });
  return { gateway, executor, toExecutor, toGateway };
}

describe("a binary session channel", () => {
  /** Runs the handshake, sealed or not, as both sides would. */
  async function open(seal: boolean, options?: Parameters<typeof pair>[0]) {
    const wires = pair(options);
    const helloNonce = createFrameNonce();
    const welcomeNonce = createFrameNonce();
    await wires.gateway.handshake({ op: "hello", nonce: helloNonce, t: 1 });
    const hello = await wires.executor.receiveHandshake(
      wires.toExecutor.shift()!,
      HELLO_SID,
    );
    expect(hello.ok).toBe(true);
    if (!hello.ok) {
      throw new Error("hello refused");
    }
    wires.executor.useKey(hello.keyIndex);
    await wires.executor.handshake(
      { op: "welcome", nonce: welcomeNonce },
      helloNonce,
    );
    const welcome = await wires.gateway.receiveHandshake(
      wires.toGateway.shift()!,
      helloNonce,
    );
    expect(welcome.ok).toBe(true);
    const sid = sessionId(helloNonce, welcomeNonce);
    await wires.gateway.begin(sid, seal);
    await wires.executor.begin(sid, seal);
    return wires;
  }

  for (const seal of [false, true]) {
    test(`messages flow both ways, ${seal ? "sealed" : "MAC'd"}`, async () => {
      const { gateway, executor, toExecutor, toGateway } = await open(seal);
      expect(gateway.sealed).toBe(seal);
      await gateway.send({ op: "ping", id: "1" });
      await gateway.send({ op: "ping", id: "2" });
      expect(toExecutor.every((frame) => (frame[3] & 0x02) !== 0)).toBe(seal);
      const one = await executor.receive(toExecutor.shift()!);
      const two = await executor.receive(toExecutor.shift()!);
      expect(
        [one, two].map((r) => r.kind === "message" && r.message.id),
      ).toEqual(["1", "2"]);
      await executor.send({ op: "pong", id: "2" });
      const pong = await gateway.receive(toGateway.shift()!);
      expect(pong.kind === "message" && pong.message.op).toBe("pong");
    });
  }

  test("a frame sent again (its packet number not rising) ends the session", async () => {
    const { gateway, executor, toExecutor } = await open(true);
    await gateway.send({ op: "ping", id: "1" });
    const frame = toExecutor.shift()!;
    expect((await executor.receive(frame)).kind).toBe("message");
    const again = await executor.receive(frame);
    expect(again).toMatchObject({ kind: "fatal", code: "VALIDATION" });
  });

  test("an unsealed frame on a sealed session ends it", async () => {
    const { executor } = await open(true);
    const plain = await encodeBinaryFrame(
      { op: "ping" },
      { pn: 5, seq: 1, ack: 0 },
      { sid: executor.sid!, dir: "g", key: KEY },
    );
    expect(await executor.receive(plain)).toMatchObject({
      kind: "fatal",
      code: "VALIDATION",
    });
  });

  test("a tampered sealed frame is SIGNATURE_INVALID", async () => {
    const { gateway, executor, toExecutor } = await open(true);
    await gateway.send({ op: "ping", id: "1" });
    const frame = toExecutor.shift()!;
    frame[BINARY_HEADER_BYTES + 1] ^= 0x01;
    expect(await executor.receive(frame)).toMatchObject({
      kind: "fatal",
      code: "SIGNATURE_INVALID",
    });
  });

  test("rotation: a gateway on the old key reads a welcome signed with it", async () => {
    // The executor holds [new, old] and the gateway only the old one: the
    // welcome and everything after are signed with the key that verified
    // the hello, which is the only one the gateway can check.
    const { gateway, executor, toGateway } = await open(true, {
      gatewayKeys: [OLD],
      executorKeys: [KEY, OLD],
    });
    await executor.send({ op: "heartbeat" });
    const beat = await gateway.receive(toGateway.shift()!);
    expect(beat.kind === "message" && beat.message.op).toBe("heartbeat");
  });

  test("the negative control: without useKey the old-key gateway cannot read the welcome", async () => {
    const wires = pair({ gatewayKeys: [OLD], executorKeys: [KEY, OLD] });
    const helloNonce = createFrameNonce();
    await wires.gateway.handshake({ op: "hello", nonce: helloNonce, t: 1 });
    const hello = await wires.executor.receiveHandshake(
      wires.toExecutor.shift()!,
      HELLO_SID,
    );
    expect(hello.ok && hello.keyIndex).toBe(1);
    await wires.executor.handshake(
      { op: "welcome", nonce: createFrameNonce() },
      helloNonce,
    );
    const welcome = await wires.gateway.receiveHandshake(
      wires.toGateway.shift()!,
      helloNonce,
    );
    expect(welcome.ok).toBe(false);
  });

  test("text channels refuse to seal", async () => {
    const text = new SessionChannel({
      role: "g",
      keys: [KEY],
      mac: () => new Uint8Array(32),
      send: async () => {},
    });
    await expect(text.begin(SID, true)).rejects.toThrow(ConfigError);
  });
});
