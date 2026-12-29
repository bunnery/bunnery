/**
 * The binary frame's test vectors: the committed file is what the generator
 * writes now, every accepted vector checks out under an HMAC, an HKDF and an
 * AES-GCM written here on `node:crypto` (the codec's default is WebCrypto),
 * the codec reads each accepted frame back and refuses each rejected one for
 * the reason given.
 */

import type {
  BinaryRejectVector,
  BinaryVectors,
} from "../../scripts/generate-binary-vectors";
import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { createDecipheriv, createHmac, hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { nodeAesGcm } from "../../lib/remote/host/aead";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { utf8 } from "../../lib/remote/mac";
import {
  decodeBinaryFrame,
  sessionCiphers,
} from "../../lib/remote/protocol/binary";
import {
  BINARY_VECTORS_PATH,
  renderBinaryVectors,
} from "../../scripts/generate-binary-vectors";

const committed = readFileSync(BINARY_VECTORS_PATH, "utf8");
const vectors = JSON.parse(committed) as BinaryVectors;
const key = utf8(vectors.secret);

/** The receiver's ciphers for a frame `dir` sent: the other role's. */
async function receiverCipher(dir: "g" | "e", aes = false) {
  const ciphers = await sessionCiphers(
    key,
    vectors.session.sid,
    dir === "g" ? "e" : "g",
    aes ? { aesGcm: nodeAesGcm, mac: nodeHmacSha256 } : {},
  );
  return ciphers.receive;
}

describe("binary frame vectors", () => {
  test("the committed file is what the generator writes", async () => {
    expect(await renderBinaryVectors()).toBe(committed);
  });

  test("the HKDF keys match node:crypto's hkdfSync", () => {
    const salt = Buffer.from(vectors.hkdf.saltHex, "hex");
    for (const dir of ["g", "e"] as const) {
      const derived = Buffer.from(
        hkdfSync("sha256", key, salt, vectors.hkdf.info[dir], 32),
      ).toString("hex");
      expect(derived, dir).toBe(vectors.hkdf.keys[dir]);
    }
    // The negative control: the info of the other direction gives another key.
    expect(
      Buffer.from(
        hkdfSync("sha256", key, salt, vectors.hkdf.info.e, 32),
      ).toString("hex"),
    ).not.toBe(vectors.hkdf.keys.g);
  });

  for (const vector of vectors.accept) {
    test(`independent check: ${vector.name}`, () => {
      const frame = Buffer.from(vector.frameHex, "hex");
      expect(frame.subarray(0, 48).toString("hex")).toBe(vector.headerHex);
      const prefix = Buffer.from(`BJ1b\n${vector.sid}\n${vector.dir}\n`);
      if (vector.sealed) {
        const tag = frame.subarray(frame.length - 16);
        const body = frame.subarray(48, frame.length - 16);
        const decipher = createDecipheriv(
          "aes-256-gcm",
          Buffer.from(vectors.hkdf.keys[vector.dir], "hex"),
          Buffer.from(vector.nonceHex!, "hex"),
        );
        decipher.setAuthTag(tag);
        const aad = Buffer.concat([prefix, frame.subarray(0, 48)]);
        expect(aad.toString("hex")).toBe(vector.authenticatedHex);
        decipher.setAAD(aad);
        const plain = Buffer.concat([decipher.update(body), decipher.final()]);
        expect(plain.toString("utf8")).toBe(vector.json);
        expect(tag.toString("hex")).toBe(vector.tagHex);
      } else {
        const payload = frame.subarray(48, frame.length - 32);
        expect(payload.toString("utf8")).toBe(vector.json);
        const input = Buffer.concat([prefix, frame.subarray(0, 48), payload]);
        expect(input.toString("hex")).toBe(vector.authenticatedHex);
        const tag = createHmac("sha256", vectors.secret)
          .update(input)
          .digest("hex");
        expect(tag).toBe(vector.tagHex);
        expect(frame.subarray(frame.length - 32).toString("hex")).toBe(tag);
      }
    });

    for (const aes of [false, true]) {
      test(`the codec reads it (${aes ? "node:crypto" : "WebCrypto"}): ${vector.name}`, async () => {
        const decoded = await decodeBinaryFrame(
          Uint8Array.fromHex(vector.frameHex),
          {
            sid: vector.sid,
            dir: vector.dir,
            keys: [key],
            ...(aes ? { mac: nodeHmacSha256 } : {}),
            ...(vector.sealed
              ? { cipher: await receiverCipher(vector.dir, aes) }
              : {}),
          },
        );
        expect(decoded.ok ? decoded.frame.json : decoded).toBe(vector.json);
        if (decoded.ok) {
          expect([
            decoded.frame.pn,
            decoded.frame.seq,
            decoded.frame.ack,
          ]).toEqual([vector.pn, vector.seq, vector.ack]);
        }
      });
    }
  }

  const refuse = async (vector: BinaryRejectVector) =>
    decodeBinaryFrame(Uint8Array.fromHex(vector.frameHex), {
      sid: vector.sid,
      dir: vector.dir,
      keys: [key],
      ...(vector.sealed ? { cipher: await receiverCipher(vector.dir) } : {}),
    });

  for (const vector of vectors.reject) {
    test(`refused (${vector.reason}): ${vector.name}`, async () => {
      const decoded = await refuse(vector);
      expect(decoded.ok ? "accepted" : decoded.reason).toBe(vector.reason);
    });
  }

  test("every rejection vector differs from an accepted frame", () => {
    const accepted = new Set(vectors.accept.map((vector) => vector.frameHex));
    const kept = vectors.reject.filter((vector) =>
      accepted.has(vector.frameHex),
    );
    // Those that reuse a good frame are refused for the context they are
    // checked in, not for their bytes.
    expect(kept.map((vector) => vector.name).sort()).toEqual(
      [
        "a frame that is not sealed, on a sealed session",
        "a hello checked as a session frame: its sid is -, not the session's",
        "a sealed frame, on a session that is not sealed",
        "reflected: the gateway's ping, checked as if the executor had sent it",
        "sealed: reflected, opened under the executor's key",
      ].sort(),
    );
  });
});
