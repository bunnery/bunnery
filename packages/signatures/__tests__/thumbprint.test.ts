/** RFC 7638 JWK thumbprints against the published values, with the naive control. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { jwkThumbprint } from "../lib";
import { thumbprintInput } from "../lib/thumbprint";
import { ED25519_JWK } from "./fixtures/rfc9421";

/** RFC 7638 §3.1's example key. */
const RSA_EXAMPLE = {
  kty: "RSA",
  n: "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
  e: "AQAB",
  alg: "RS256",
  kid: "2011-04-29",
};

/** RFC 9449's DPoP example key (its Figures 5 and 13). */
const DPOP_EXAMPLE = {
  kty: "EC",
  crv: "P-256",
  x: "l8tFrhx-34tV3hRICRDY9zCkDlpBhF42UQUfWVAWBFs",
  y: "9VE4jf_Ok_o64zbTTlcuNJajHmt6v9TDVrU0CdvGRDA",
};

describe("jwkThumbprint", () => {
  it("reproduces RFC 7638 §3.1 (RSA)", async () => {
    expect(await jwkThumbprint(RSA_EXAMPLE)).toBe(
      "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs",
    );
  });

  it("reproduces RFC 9449 §6.1's jkt (EC P-256)", async () => {
    expect(await jwkThumbprint(DPOP_EXAMPLE)).toBe(
      "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I",
    );
  });

  it("control: the JSON as given hashes to another value", () => {
    const naive = createHash("sha256")
      .update(JSON.stringify(DPOP_EXAMPLE))
      .digest("base64url");
    expect(naive).not.toBe("0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I");
  });

  it("gives a private key its public key's thumbprint (RFC 7638 §3.2.1)", async () => {
    const { d: _d, ...publicHalf } = ED25519_JWK;
    expect(await jwkThumbprint(ED25519_JWK)).toBe(
      await jwkThumbprint(publicHalf),
    );
    expect(thumbprintInput(ED25519_JWK)).toBe(
      `{"crv":"Ed25519","kty":"OKP","x":"${ED25519_JWK.x}"}`,
    );
  });

  it("takes a key WebCrypto exported", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    expect(await jwkThumbprint(jwk)).toMatch(/^[\w-]{43}$/);
  });

  it("refuses another key type or a missing member", async () => {
    expect(() => thumbprintInput({ kty: "oct" })).toThrow(
      'a JWK thumbprint needs a key of type OKP, EC or RSA, not "oct"',
    );
    expect(() => thumbprintInput({ kty: "EC", crv: "P-256", x: "a" })).toThrow(
      'a EC JWK needs the member "y" as a string',
    );
    await expect(jwkThumbprint({})).rejects.toThrow(TypeError);
  });
});
