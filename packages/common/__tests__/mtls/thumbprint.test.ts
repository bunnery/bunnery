import { X509Certificate } from "node:crypto";
import { Buffer } from "node:buffer";
import { afterAll, describe, expect, it } from "bun:test";
import { normalizeThumbprint, thumbprintOf } from "../../lib/mtls/index";
import { testCa } from "../../lib/mtls/testing";

const ca = testCa();
const client = ca.client("billing-api");
afterAll(() => ca.cleanup());

const x509 = new X509Certificate(client.cert);
const expected = client.thumbprint;
const hex = Buffer.from(expected, "base64url").toString("hex");

describe("normalizeThumbprint", () => {
  it("reads every encoding a proxy forwards as the same 43-character base64url value", () => {
    const forms = [
      expected,
      hex,
      hex.toUpperCase(),
      x509.fingerprint256, // colon-separated upper-case hex
      Buffer.from(expected, "base64url").toString("base64"), // padded base64
      Buffer.from(expected, "base64url").toString("base64").replace(/=$/, ""),
      `x5t#S256:${expected}`,
      `sha256:${hex}`,
      `  ${hex}  `,
    ];
    for (const form of forms)
      expect(normalizeThumbprint(form), form).toBe(expected);
    expect(expected).toMatch(/^[\w-]{43}$/);
  });

  it("refuses what is not a SHA-256 thumbprint", () => {
    for (const bad of [
      expected.slice(0, 42), // 42 characters
      `${expected}A`,
      hex.slice(0, 40), // a SHA-1 fingerprint
      "",
      "not a thumbprint at all, not even close to one, really not",
      `${hex.slice(0, 62)}zz`,
    ]) {
      expect(() => normalizeThumbprint(bad), bad).toThrow(TypeError);
    }
    expect(() => normalizeThumbprint(42 as unknown as string)).toThrow(
      TypeError,
    );
  });
});

describe("thumbprintOf", () => {
  it("is the SHA-256 of the DER, from an X509Certificate, its DER or PEM", () => {
    expect(thumbprintOf(x509)).toBe(expected);
    expect(thumbprintOf(x509.raw)).toBe(expected);
    expect(thumbprintOf(client.cert)).toBe(expected);
    expect(normalizeThumbprint(x509.fingerprint256)).toBe(thumbprintOf(x509));
  });

  it("control: another certificate gives another thumbprint", () => {
    expect(thumbprintOf(ca.client("orders-api").cert)).not.toBe(expected);
  });

  it("refuses PEM text with no certificate", () => {
    expect(() => thumbprintOf(client.key)).toThrow(TypeError);
  });
});
