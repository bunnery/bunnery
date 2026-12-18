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
import { utf8 } from "../lib/bytes";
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
import { permute, sha3 } from "../lib/sha3";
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

/**
 * SHA3-256 of any length, on the encryptor's permutation: the sponge the
 * one-block `sha3()` is the first step of, so the FIPS 202 vectors of several
 * blocks can check the permutation run after run.
 */
function sponge(input: Uint8Array): string {
  const rate = 136;
  const padded = new Uint8Array(input.length + rate - (input.length % rate));
  padded.set(input);
  padded[input.length] ^= 0x06;
  padded[padded.length - 1] ^= 0x80;
  const bytes = new Uint8Array(200);
  const state = new Int32Array(bytes.buffer);
  for (let at = 0; at < padded.length; at += rate) {
    for (let i = 0; i < rate; i++) bytes[i] ^= padded[at + i];
    permute(state);
  }
  return toHex(bytes.subarray(0, 32));
}

/** The SHA3-256 examples published with FIPS 202, and the long-message test. */
const FIPS_202: readonly (readonly [string, Uint8Array, string])[] = [
  [
    "the empty message",
    new Uint8Array(0),
    "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a",
  ],
  [
    '"abc"',
    utf8("abc"),
    "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
  ],
  [
    "the 448-bit message",
    utf8("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    "41c0dba2a9d6240849100376a8235e2c82e1b9998a999e21db32dd97496d3376",
  ],
  [
    "the 896-bit message, one block and a part",
    utf8(
      "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
    ),
    "916f6061fe879741ca6469b43971dfdb28b1a32dc36cb3254e812be27aad1d18",
  ],
  [
    "200 bytes of 0xa3, two blocks",
    new Uint8Array(200).fill(0xa3),
    "79f38adec5c20307a98ef76e8324afbfd46cfd81b22e3973c65fa1bd9de31787",
  ],
  [
    'a million "a", 7,353 blocks',
    new Uint8Array(1_000_000).fill(0x61),
    "5c8875ae474a3634ba4fd55ec85bffd661f32aca75c6d699d0cdcb6c115891c1",
  ],
];

describe("sha3()", () => {
  it.each(FIPS_202.filter(([, input]) => input.length < 136))(
    "gives FIPS 202's digest of %s",
    (_, input, digest) => {
      expect(toHex(sha3(input))).toBe(digest);
    },
  );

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

describe("the permutation sha3() runs", () => {
  it.each(FIPS_202)("gives FIPS 202's digest of %s", (_, input, digest) => {
    expect(sponge(input)).toBe(digest);
  });

  it("equals node:crypto's SHA3-256 across the block boundaries", () => {
    for (let length = 0; length <= 3 * 136 + 1; length++) {
      const input = randomBytes(length);
      expect(sponge(input)).toBe(
        createHash("sha3-256").update(input).digest("hex"),
      );
    }
  });
});
