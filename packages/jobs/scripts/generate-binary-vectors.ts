#!/usr/bin/env bun
/**
 * Generates the binary frame's test vectors (PROTOCOL.md Appendix V.4 and
 * V.5): for a fixed secret, session, role and header, the exact bytes MAC'd
 * and the frame, MAC'd or sealed; the session's two HKDF direction keys;
 * and frames a correct implementation must refuse, with why. An implementer
 * in another language checks their codec against these without running Bun.
 *
 * ```bash
 * bun scripts/generate-binary-vectors.ts          # rewrite the vectors file
 * bun scripts/generate-binary-vectors.ts --check  # exit 1 if it is stale
 * ```
 *
 * `__tests__/remote/remote-binary-vectors.test.ts` runs the same generator
 * and fails when the committed file differs; it also checks every vector
 * with an HMAC, an HKDF and an AES-GCM written independently of the codec,
 * on `node:crypto` where the codec uses WebCrypto.
 */

import type { FrameMessage, FrameRole } from "../lib/remote/protocol/frame";
import process from "node:process";
import { toHex, utf8 } from "../lib/remote/mac";
import {
  BINARY_HEADER_BYTES,
  encodeBinaryFrame,
  encodeBinaryPayload,
  FLAG_HANDSHAKE,
  sessionCiphers,
  sessionKeys,
} from "../lib/remote/protocol/binary";
import { HELLO_SID, sessionId } from "../lib/remote/protocol/frame";

/** Where the vectors are committed. */
export const BINARY_VECTORS_PATH = new URL(
  "../__tests__/remote/fixtures/binary-frame-vectors.json",
  import.meta.url,
).pathname;

/** The secret every vector uses: the text vectors' own. */
export const BINARY_VECTOR_SECRET = "bun-jobs-test-secret";
/** The dialler's `hello` nonce: the text vectors' own. */
const NONCE_DIALLER = "q3JtZ2FfZ3c0bE1uUXpXRA";
/** The dialled side's `welcome` nonce. */
const NONCE_DIALLED = "Ym9iX2V4ZWN1dG9yX25vbg";
/** The session id the two make. */
const SID = sessionId(NONCE_DIALLER, NONCE_DIALLED);

/** A frame that a receiver accepts. */
export interface BinaryAcceptVector {
  /** What it shows. */
  name: string;
  /** The session id it is MAC'd or sealed with. */
  sid: string;
  /** The sender's role. */
  dir: FrameRole;
  /** Whether it is sealed. */
  sealed: boolean;
  /** Its packet number. */
  pn: number;
  /** Its sequence number. */
  seq: number;
  /** Its acknowledgement. */
  ack: number;
  /** The message, exactly as serialised. */
  json: string;
  /** The 48-byte header, hex. */
  headerHex: string;
  /** The bytes MAC'd (unsealed), or the AAD (sealed), hex. */
  authenticatedHex: string;
  /** The AES-GCM nonce, hex, when sealed. */
  nonceHex?: string;
  /** The tag, hex: 32 bytes of HMAC, or 16 of AES-GCM. */
  tagHex: string;
  /** The whole frame, hex: header, payload (or ciphertext), tag. */
  frameHex: string;
}

/** A frame that a receiver refuses. */
export interface BinaryRejectVector {
  /** What is wrong with it. */
  name: string;
  /** The session id the receiver expects. */
  sid: string;
  /** The sender role the receiver expects. */
  dir: FrameRole;
  /** Whether the receiver's session is sealed. */
  sealed: boolean;
  /** The bytes received, hex. */
  frameHex: string;
  /** Why it is refused: `mac`, `malformed` or `context`. */
  reason: "mac" | "malformed" | "context";
}

/** The whole vectors file. */
export interface BinaryVectors {
  /** What the file is. */
  description: string;
  /** The script that writes it. */
  generatedBy: string;
  /** The secret, as UTF-8. */
  secret: string;
  /** The two nonces and the session id. */
  session: { nonceDialler: string; nonceDialled: string; sid: string };
  /** The HKDF inputs and the two direction keys. */
  hkdf: {
    /** The salt: both nonces' bytes, hex. */
    saltHex: string;
    /** The info of each direction's key, as text. */
    info: { g: string; e: string };
    /** The keys, hex. */
    keys: { g: string; e: string };
  };
  /** Frames a receiver accepts. */
  accept: BinaryAcceptVector[];
  /** Frames a receiver refuses. */
  reject: BinaryRejectVector[];
}

/** Some bytes with one changed. */
function flip(bytes: Uint8Array, at: number): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[at] ^= 0x01;
  return copy;
}

/** The bytes of a hex string. */
function fromHexString(hex: string): Uint8Array {
  return Uint8Array.fromHex(hex);
}

/** Builds every vector from the codec itself. */
export async function generateBinaryVectors(): Promise<BinaryVectors> {
  const key = utf8(BINARY_VECTOR_SECRET);
  const keys = await sessionKeys(key, SID);
  const gateway = await sessionCiphers(key, SID, "g");
  const executor = await sessionCiphers(key, SID, "e");
  const prefix = (sid: string, dir: FrameRole) =>
    utf8(`BJ1b\n${sid}\n${dir}\n`);

  const vector = async (
    name: string,
    message: FrameMessage,
    fields: { pn: number; seq: number; ack: number },
    sid: string,
    dir: FrameRole,
    sealed: boolean,
  ): Promise<BinaryAcceptVector> => {
    const cipher = sealed
      ? dir === "g"
        ? gateway.send
        : executor.send
      : undefined;
    const frame = await encodeBinaryFrame(message, fields, {
      sid,
      dir,
      key,
      ...(cipher === undefined ? {} : { cipher }),
    });
    const header = frame.subarray(0, BINARY_HEADER_BYTES);
    const tagLength = sealed ? 16 : 32;
    const payload = frame.subarray(
      BINARY_HEADER_BYTES,
      frame.length - tagLength,
    );
    const authenticated = new Uint8Array([
      ...prefix(sid, dir),
      ...header,
      ...(sealed ? [] : payload),
    ]);
    const nonce = new Uint8Array(12);
    new DataView(nonce.buffer).setUint32(0, dir === "g" ? 0x67 : 0x65);
    new DataView(nonce.buffer).setUint32(8, fields.pn);
    return {
      name,
      sid,
      dir,
      sealed,
      ...fields,
      json: JSON.stringify(message),
      headerHex: toHex(header),
      authenticatedHex: toHex(authenticated),
      ...(sealed ? { nonceHex: toHex(nonce) } : {}),
      tagHex: toHex(frame.subarray(frame.length - tagLength)),
      frameHex: toHex(frame),
    };
  };

  const hello = await vector(
    'hello, from a dialling gateway: sid "-", pn 0, HANDSHAKE, asking to seal',
    {
      op: "hello",
      v: 1,
      protocols: [1],
      role: "gateway",
      nonce: NONCE_DIALLER,
      t: 1_790_000_000,
      seal: true,
      at: 1_790_000_000_000,
    },
    { pn: 0, seq: 0, ack: 0 },
    HELLO_SID,
    "g",
    false,
  );
  const welcome = await vector(
    "welcome, from the executor: sid is the hello's nonce, pn 0, HANDSHAKE",
    {
      op: "welcome",
      v: 1,
      protocol: 1,
      role: "executor",
      nonce: NONCE_DIALLED,
      names: ["resize-image"],
      maxBatch: 25,
      maxDurationMs: 3_300_000,
      capacity: { inFlight: 0, max: 8, accepting: true },
      seal: true,
      now: 1_790_000_000_123,
      at: 1_790_000_000_123,
    },
    { pn: 0, seq: 0, ack: 0 },
    NONCE_DIALLER,
    "e",
    false,
  );
  const refusalMessage: FrameMessage = {
    op: "close",
    code: "SIGNATURE_TIMESTAMP",
    at: 1_790_000_000_123,
  };
  const refusal = await vector(
    "a refusal, from the executor in the welcome's place: close at seq 0, HANDSHAKE, MAC'd with the hello's nonce",
    refusalMessage,
    { pn: 0, seq: 0, ack: 0 },
    NONCE_DIALLER,
    "e",
    false,
  );
  /** A refusal's payload under other flags or another sid, MAC'd correctly. */
  const refusalWith = async (flags: number, sid: string) =>
    toHex(
      await encodeBinaryPayload(
        utf8(JSON.stringify(refusalMessage)),
        flags,
        { pn: 0, seq: 0, ack: 0 },
        { sid, dir: "e", key },
      ),
    );
  const ping: FrameMessage = { op: "ping", id: "p-1", at: 1_790_000_000_200 };
  const macInvoke = await vector(
    "ping, gateway to executor, MAC'd (a TLS or Unix session): pn 1, seq 1, SEQUENCED",
    ping,
    { pn: 1, seq: 1, ack: 0 },
    SID,
    "g",
    false,
  );
  const sealedPing = await vector(
    "the same ping, sealed (plain TCP): the payload is ciphertext, the tag 16 bytes",
    ping,
    { pn: 1, seq: 1, ack: 0 },
    SID,
    "g",
    true,
  );
  const sealedPong = await vector(
    "pong, executor to gateway, sealed: pn 1, seq 1, acknowledging the ping",
    {
      op: "pong",
      id: "p-1",
      capacity: { inFlight: 0, max: 8, accepting: true },
      at: 1_790_000_000_210,
    },
    { pn: 1, seq: 1, ack: 1 },
    SID,
    "e",
    true,
  );
  const sealedAck = await vector(
    "a bare ack, gateway to executor, sealed: seq 0, not SEQUENCED",
    { op: "ack" },
    { pn: 2, seq: 0, ack: 1 },
    SID,
    "g",
    true,
  );
  const big = await vector(
    "the largest pn, seq and ack: 2^53 - 1",
    {
      op: "heartbeat",
      running: [],
      capacity: { inFlight: 0, max: 8, accepting: true },
      at: 1_790_000_010_470,
    },
    {
      pn: Number.MAX_SAFE_INTEGER,
      seq: Number.MAX_SAFE_INTEGER,
      ack: Number.MAX_SAFE_INTEGER,
    },
    SID,
    "e",
    false,
  );

  const macFrame = fromHexString(macInvoke.frameHex);
  const sealedFrame = fromHexString(sealedPing.frameHex);
  const withByte = (bytes: Uint8Array, at: number, value: number) => {
    const copy = new Uint8Array(bytes);
    copy[at] = value;
    return copy;
  };
  const tooBig = new Uint8Array(macFrame);
  new DataView(tooBig.buffer).setUint32(12, 0x20_0000);

  const reject: BinaryRejectVector[] = [
    {
      name: "reflected: the gateway's ping, checked as if the executor had sent it",
      sid: SID,
      dir: "e",
      sealed: false,
      frameHex: macInvoke.frameHex,
      reason: "mac",
    },
    {
      name: "pn changed from 1 to 2, tag kept",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: toHex(withByte(macFrame, 19, 2)),
      reason: "mac",
    },
    {
      name: "one byte of the payload changed",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: toHex(flip(macFrame, BINARY_HEADER_BYTES + 2)),
      reason: "mac",
    },
    {
      name: "sealed: one byte of the ciphertext changed",
      sid: SID,
      dir: "g",
      sealed: true,
      frameHex: toHex(flip(sealedFrame, BINARY_HEADER_BYTES)),
      reason: "mac",
    },
    {
      name: "sealed: reflected, opened under the executor's key",
      sid: SID,
      dir: "e",
      sealed: true,
      frameHex: sealedPing.frameHex,
      reason: "mac",
    },
    {
      name: "sealed: the header's ack changed, tag kept (the header is authenticated)",
      sid: SID,
      dir: "g",
      sealed: true,
      frameHex: toHex(withByte(sealedFrame, 35, 1)),
      reason: "mac",
    },
    {
      name: "a frame that is not sealed, on a sealed session",
      sid: SID,
      dir: "g",
      sealed: true,
      frameHex: macInvoke.frameHex,
      reason: "context",
    },
    {
      name: "a sealed frame, on a session that is not sealed",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: sealedPing.frameHex,
      reason: "context",
    },
    {
      name: "a flag version 1 does not define (bit 4)",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: toHex(withByte(macFrame, 3, macFrame[3] | 0x10)),
      reason: "malformed",
    },
    {
      name: "version 2",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: toHex(withByte(macFrame, 2, 2)),
      reason: "malformed",
    },
    {
      name: "seq 1 without SEQUENCED",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: toHex(withByte(macFrame, 3, 0)),
      reason: "malformed",
    },
    {
      name: "a pn above 2^53 - 1",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: toHex(tooBig),
      reason: "malformed",
    },
    {
      name: "a hello checked as a session frame: its sid is -, not the session's",
      sid: SID,
      dir: "g",
      sealed: false,
      frameHex: hello.frameHex,
      reason: "mac",
    },
    {
      name: "a close at seq 0 without HANDSHAKE",
      sid: NONCE_DIALLER,
      dir: "e",
      sealed: false,
      frameHex: await refusalWith(0, NONCE_DIALLER),
      reason: "context",
    },
    {
      name: "a refusal MAC'd with the session's sid, not a hello's nonce",
      sid: SID,
      dir: "e",
      sealed: false,
      frameHex: await refusalWith(FLAG_HANDSHAKE, SID),
      reason: "context",
    },
  ];

  return {
    description:
      "Binary frame test vectors for the bun-jobs remote-worker protocol, version 1. MACs are HMAC-SHA256 keyed with the UTF-8 bytes of `secret`; sealed frames are AES-256-GCM under the session's direction keys.",
    generatedBy: "packages/jobs/scripts/generate-binary-vectors.ts",
    secret: BINARY_VECTOR_SECRET,
    session: {
      nonceDialler: NONCE_DIALLER,
      nonceDialled: NONCE_DIALLED,
      sid: SID,
    },
    hkdf: {
      saltHex: toHex(
        new Uint8Array([
          ...Uint8Array.fromBase64(NONCE_DIALLER, { alphabet: "base64url" }),
          ...Uint8Array.fromBase64(NONCE_DIALLED, { alphabet: "base64url" }),
        ]),
      ),
      info: { g: "bun-jobs/1 aead g", e: "bun-jobs/1 aead e" },
      keys: { g: toHex(keys.g), e: toHex(keys.e) },
    },
    accept: [
      hello,
      welcome,
      refusal,
      macInvoke,
      sealedPing,
      sealedPong,
      sealedAck,
      big,
    ],
    reject,
  };
}

/** The file's text: two-space JSON and a final newline. */
export async function renderBinaryVectors(): Promise<string> {
  return `${JSON.stringify(await generateBinaryVectors(), null, 2)}\n`;
}

if (import.meta.main) {
  const text = await renderBinaryVectors();
  if (process.argv.includes("--check")) {
    const current = await Bun.file(BINARY_VECTORS_PATH)
      .text()
      .catch(() => "");
    if (current !== text) {
      process.stderr.write(
        `${BINARY_VECTORS_PATH} is stale: run bun scripts/generate-binary-vectors.ts\n`,
      );
      process.exit(1);
    }
    process.stdout.write("The binary frame vectors are current.\n");
  } else {
    await Bun.write(BINARY_VECTORS_PATH, text);
    process.stdout.write(`Wrote ${BINARY_VECTORS_PATH}\n`);
  }
}
