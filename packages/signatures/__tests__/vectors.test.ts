/**
 * RFC 9421's test vectors (Appendix B.2), through the public functions: the
 * signature bases must equal the published ones, the deterministic
 * signatures (hmac-sha256, ed25519) must be reproduced byte for byte, and
 * the randomised ones (rsa-pss-sha512) must verify with the published key.
 * Every case has a control that must fail.
 */
import {
  constants,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "bun:test";
import { parseSignatureInput, signatureBase } from "../lib";
import { parseDictionary } from "../lib/structured";
import {
  B2,
  ED25519_JWK,
  RSA_PSS_PUBLIC,
  SHARED_SECRET_BASE64,
  testRequest,
} from "./fixtures/rfc9421";

/** The one member of a `Signature-Input` field, by its label. */
function inputOf(field: string) {
  const inputs = parseSignatureInput(field);
  expect(inputs?.size).toBe(1);
  return [...inputs!.values()][0];
}

/** The signature bytes of a `Signature` field with one member. */
function signatureOf(field: string): Uint8Array {
  const members = parseDictionary(field);
  const member = [...members!.values()][0];
  if (!("value" in member) || !(member.value instanceof Uint8Array))
    throw new Error("not a byte sequence");
  return member.value;
}

const rsaPss = createPublicKey(RSA_PSS_PUBLIC);
const edPublic = createPublicKey({
  key: { kty: "OKP", crv: "Ed25519", x: ED25519_JWK.x },
  format: "jwk",
});
const edPrivate = createPrivateKey({ key: { ...ED25519_JWK }, format: "jwk" });
const secret = Buffer.from(SHARED_SECRET_BASE64, "base64");

/** Verifies an rsa-pss-sha512 signature (RFC 9421 §3.3.1). */
function verifyPss(base: string, signature: Uint8Array): boolean {
  return verify(
    "sha512",
    Buffer.from(base),
    { key: rsaPss, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 64 },
    signature,
  );
}

describe("RFC 9421 B.2.1, a minimal signature (rsa-pss-sha512)", () => {
  it("builds the published base, which the published signature verifies", () => {
    const base = signatureBase(testRequest(), inputOf(B2.b21.input));
    expect(base).toBe(B2.b21.base);
    expect(verifyPss(base, signatureOf(B2.b21.signature))).toBe(true);
  });

  it("control: a parameter changed fails", () => {
    const base = B2.b21.base.replace("1618884473", "1618884474");
    expect(verifyPss(base, signatureOf(B2.b21.signature))).toBe(false);
  });
});

describe("RFC 9421 B.2.2, a component with parameters", () => {
  it("is not supported: the field does not parse", () => {
    expect(parseSignatureInput(B2.b22.input)).toBeUndefined();
  });
});

describe("RFC 9421 B.2.3, full coverage (rsa-pss-sha512)", () => {
  it("builds the published base, which the published signature verifies", () => {
    const base = signatureBase(testRequest(), inputOf(B2.b23.input));
    expect(base).toBe(B2.b23.base);
    expect(verifyPss(base, signatureOf(B2.b23.signature))).toBe(true);
  });

  it("control: the query re-ordered fails", () => {
    const base = signatureBase(
      testRequest("https://example.com/foo?Pet=dog&param=Value"),
      inputOf(B2.b23.input),
    );
    expect(verifyPss(base, signatureOf(B2.b23.signature))).toBe(false);
  });
});

describe("RFC 9421 B.2.5, hmac-sha256", () => {
  it("builds the published base and reproduces the published signature", () => {
    const base = signatureBase(testRequest(), inputOf(B2.b25.input));
    expect(base).toBe(B2.b25.base);
    const mac = createHmac("sha256", secret).update(base).digest();
    expect(mac.equals(signatureOf(B2.b25.signature))).toBe(true);
  });

  it("control: an HMAC over the base's SHA-256 does not reproduce it", () => {
    const prehashed = createHmac("sha256", secret)
      .update(createHash("sha256").update(B2.b25.base).digest())
      .digest();
    expect(prehashed.equals(signatureOf(B2.b25.signature))).toBe(false);
  });
});

describe("RFC 9421 B.2.6, ed25519", () => {
  const published = signatureOf(B2.b26.signature);

  it("builds the published base and reproduces the published signature", () => {
    const base = signatureBase(testRequest(), inputOf(B2.b26.input));
    expect(base).toBe(B2.b26.base);
    expect(verify(null, Buffer.from(base), edPublic, published)).toBe(true);
    expect(
      sign(null, Buffer.from(base), edPrivate).equals(Buffer.from(published)),
    ).toBe(true);
  });

  it("verifies on WebCrypto too", async () => {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "OKP", crv: "Ed25519", x: ED25519_JWK.x },
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const base = new TextEncoder().encode(B2.b26.base);
    expect(
      await crypto.subtle.verify(
        { name: "Ed25519" },
        key,
        published as Uint8Array<ArrayBuffer>,
        base,
      ),
    ).toBe(true);
  });

  it("control: another path fails", () => {
    const base = signatureBase(
      testRequest("https://example.com/fop?param=Value&Pet=dog"),
      inputOf(B2.b26.input),
    );
    expect(verify(null, Buffer.from(base), edPublic, published)).toBe(false);
  });

  it("control: the label inside @signature-params fails", () => {
    const base = B2.b26.base.replace(
      '"@signature-params": ',
      '"@signature-params": sig-b26=',
    );
    expect(verify(null, Buffer.from(base), edPublic, published)).toBe(false);
  });

  it("control: the parameters re-ordered fail, so their order is kept", () => {
    const reordered = B2.b26.input.replace(
      ';created=1618884473;keyid="test-key-ed25519"',
      ';keyid="test-key-ed25519";created=1618884473',
    );
    const input = inputOf(reordered);
    expect(input.value).toEndWith(
      ';keyid="test-key-ed25519";created=1618884473',
    );
    const base = signatureBase(testRequest(), input);
    expect(verify(null, Buffer.from(base), edPublic, published)).toBe(false);
  });
});
