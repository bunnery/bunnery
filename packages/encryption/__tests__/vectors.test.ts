/**
 * The published test vectors, against both halves: RFC 9180's for the
 * classic suite, every value it has, and draft-ietf-hpke-pq's for the hybrid
 * one. Two implementations that agree with each other could share a mistake;
 * these cannot. WebCrypto cannot be told which randomness ML-KEM uses, so the
 * hybrid sender is held to another implementation instead
 * (`interop.test.ts`).
 */
import type { EphemeralKeys } from "../lib/hpke";
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { recordNonce, SUITE } from "../lib/format";
import { encapsulateClassic, schedule, suiteId } from "../lib/hpke";
import {
  decapsulateClassic,
  decapsulateHybrid,
  exportSecret,
  hybridKey,
  openAead,
  schedule as serverSchedule,
  x25519Key,
} from "../lib/server/hpke";
import { sha3 } from "../lib/sha3";
import hybrid from "./fixtures/mlkem768x25519.json";
import vector from "./fixtures/rfc9180.json";
import { hex, toHex } from "./helpers";

/** The vector's one-time pair, as WebCrypto keys. */
async function ephemeral(): Promise<EphemeralKeys> {
  const jwk = { kty: "OKP", crv: "X25519" };
  const url = (text: string): string =>
    hex(text).toBase64({ alphabet: "base64url", omitPadding: true });
  return {
    privateKey: await crypto.subtle.importKey(
      "jwk",
      { ...jwk, d: url(vector.skEm), x: url(vector.pkEm) },
      { name: "X25519" },
      false,
      ["deriveBits"],
    ),
    publicKey: await crypto.subtle.importKey(
      "raw",
      hex(vector.pkEm),
      { name: "X25519" },
      true,
      [],
    ),
  };
}

const PUBLISHED = {
  key: vector.key,
  baseNonce: vector.base_nonce,
  exporterSecret: vector.exporter_secret,
};

const CLASSIC = suiteId(SUITE.classic);

/** A schedule's secrets, in hex. */
function secrets(from: {
  key: Uint8Array;
  baseNonce: Uint8Array;
  exporterSecret: Uint8Array;
}) {
  return {
    key: toHex(from.key),
    baseNonce: toHex(from.baseNonce),
    exporterSecret: toHex(from.exporterSecret),
  };
}

describe("RFC 9180's test vector", () => {
  it("the WebCrypto sender derives every published secret", async () => {
    const { enc, shared } = await encapsulateClassic(
      hex(vector.pkRm),
      await ephemeral(),
    );
    expect(toHex(enc)).toBe(vector.enc);
    expect(toHex(shared)).toBe(vector.shared_secret);
    expect(secrets(await schedule(shared, CLASSIC, hex(vector.info)))).toEqual(
      PUBLISHED,
    );
  });

  it("the node:crypto receiver derives every published secret", () => {
    const key = x25519Key(hex(vector.skRm));
    expect(toHex(key.publicKey)).toBe(vector.pkRm);
    const shared = decapsulateClassic(key, hex(vector.enc));
    expect(toHex(shared)).toBe(vector.shared_secret);
    expect(secrets(serverSchedule(shared, CLASSIC, hex(vector.info)))).toEqual(
      PUBLISHED,
    );
  });

  it("negative control: another info, or the other suite, gives other secrets", () => {
    const shared = hex(vector.shared_secret);
    for (const other of [
      serverSchedule(shared, CLASSIC, hex("00")),
      serverSchedule(shared, suiteId(SUITE.hybrid), hex(vector.info)),
    ])
      expect(toHex(other.key)).not.toBe(vector.key);
  });

  it.each(vector.encryptions)(
    "record $index has the published nonce, and its ciphertext opens",
    ({ index, nonce, aad, ct, pt }) => {
      expect(toHex(recordNonce(hex(vector.base_nonce), index))).toBe(nonce);
      const opened = openAead(hex(vector.key), hex(nonce), hex(aad), hex(ct));
      expect(toHex(opened)).toBe(pt);
    },
  );

  it.each(vector.exports)(
    'exports the published secret for the context "$exporter_context"',
    ({ exporter_context, L, exported_value }) => {
      const secret = exportSecret(
        { exporterSecret: hex(vector.exporter_secret) },
        CLASSIC,
        hex(exporter_context),
        L,
      );
      expect(toHex(secret)).toBe(exported_value);
    },
  );
});

describe("the MLKEM768-X25519 test vector", () => {
  const suite = [...hex(hybrid.suite_id)];
  const published = {
    key: hybrid.key,
    baseNonce: hybrid.base_nonce,
    exporterSecret: hybrid.exporter_secret,
  };

  it("has the suite's id, but for the cipher", () => {
    expect(suiteId(SUITE.hybrid).slice(0, -1)).toEqual(suite.slice(0, -1));
  });

  it("the receiver derives the published public key and every secret", async () => {
    const key = hybridKey(hex(hybrid.skRm));
    expect(toHex(key.publicKey)).toBe(hybrid.pkRm);
    const shared = await decapsulateHybrid(key, hex(hybrid.enc));
    expect(toHex(shared)).toBe(hybrid.shared_secret);
    const info = hex(hybrid.info);
    expect(secrets(serverSchedule(shared, suite, info))).toEqual(published);
    expect(secrets(await schedule(shared, suite, info))).toEqual(published);
  });

  it.each(hybrid.exports)(
    'exports the published secret for the context "$exporter_context"',
    ({ exporter_context, L, exported_value }) => {
      const secret = exportSecret(
        { exporterSecret: hex(hybrid.exporter_secret) },
        suite,
        hex(exporter_context),
        L,
      );
      expect(toHex(secret)).toBe(exported_value);
    },
  );
});

describe("sha3()", () => {
  it("equals node:crypto's SHA3-256 for every length it takes", () => {
    for (let length = 0; length < 136; length++)
      for (let i = 0; i < 4; i++) {
        const input = randomBytes(length);
        expect(toHex(sha3(input))).toBe(
          createHash("sha3-256").update(input).digest("hex"),
        );
      }
  });

  it("refuses what does not fit one block", () => {
    expect(() => sha3(new Uint8Array(136))).toThrow(RangeError);
  });
});
