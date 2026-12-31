/**
 * The readers that replaced casts in the verifiers: a JWS part is read as
 * JSON and checked in place, a proof's `jwk` is copied member by member, an
 * `aud` list may hold anything, and `serializeSignatureInput()` writes only
 * the parameters RFC 9421 types, in their order, each checked.
 */
import { Buffer } from "node:buffer";
import { describe, expect, it } from "bun:test";
import { serializeSignatureInput } from "../../lib";
import { toBase64Url } from "../../lib/bytes";
import { verifyClientAssertion, verifyDpopProof } from "../../lib/server";
import { isJsonObject } from "../../lib/server/json";
import { freshPair } from "../fixtures/keys";

const NOW = 1_700_000_000_000;
const URL_ = "https://api.example.com/orders";
const TOKEN_URL = "https://api.example.com/oauth/token";

/** A JWS of these parts, as JSON text, signed by nothing that verifies. */
function unsigned(header: string, payload: string): string {
  const enc = (text: string) => toBase64Url(Buffer.from(text));
  return `${enc(header)}.${enc(payload)}.${toBase64Url(new Uint8Array(64))}`;
}

describe("isJsonObject", () => {
  it("takes a JSON object, every member checked", () => {
    expect(isJsonObject(JSON.parse('{"a":[1,"b",null,{"c":true}]}'))).toBe(
      true,
    );
    expect(isJsonObject({})).toBe(true);
  });

  it("refuses an array, a primitive, null and a member that is not JSON", () => {
    expect(isJsonObject([])).toBe(false);
    expect(isJsonObject("x")).toBe(false);
    expect(isJsonObject(null)).toBe(false);
    expect(isJsonObject({ a: { b: () => 1 } })).toBe(false);
    expect(isJsonObject({ a: [undefined] })).toBe(false);
  });

  it("keeps a __proto__ member a member: it is not copied", () => {
    const parsed: unknown = JSON.parse('{"__proto__":{"alg":"EdDSA"}}');
    expect(isJsonObject(parsed)).toBe(true);
    if (!isJsonObject(parsed)) return;
    expect(parsed.alg).toBeUndefined();
    expect(Object.hasOwn(parsed, "__proto__")).toBe(true);
  });
});

describe("verifyDpopProof reads its parts as JSON", () => {
  const options = { method: "GET", url: URL_, now: NOW };
  const reason = (proof: string) => verifyDpopProof(proof, options).reason;

  it("refuses a part that is a JSON array or a string", () => {
    expect(reason(unsigned("[]", "{}"))).toBe(
      "the DPoP proof is refused: a part is not base64url JSON",
    );
    expect(reason(unsigned("{}", '"claims"'))).toBe(
      "the DPoP proof is refused: a part is not base64url JSON",
    );
  });

  it("does not read a header member through a __proto__ member", () => {
    expect(
      reason(unsigned('{"__proto__":{"typ":"dpop+jwt","alg":"EdDSA"}}', "{}")),
    ).toBe('the DPoP proof is refused: its typ is not "dpop+jwt"');
  });

  it("refuses a jwk that is not an Ed25519 or a P-256 public key", () => {
    const x = "l8tFrhx-34tV3hRICRDY9zCkDlpBhF42UQUfWVAWBFs";
    const y = "9VE4jf_Ok_o64zbTTlcuNJajHmt6v9TDVrU0CdvGRDA";
    const header = (jwk: object) =>
      JSON.stringify({ typ: "dpop+jwt", alg: "ES256", jwk });
    const refused =
      "the DPoP proof is refused: its jwk is not an Ed25519 or a P-256 public key";
    // EC without y, EC with a y of the wrong length, a curve of the other kind, x not a string.
    expect(reason(unsigned(header({ kty: "EC", crv: "P-256", x }), "{}"))).toBe(
      refused,
    );
    expect(
      reason(
        unsigned(header({ kty: "EC", crv: "P-256", x, y: "short" }), "{}"),
      ),
    ).toBe(refused);
    expect(
      reason(unsigned(header({ kty: "OKP", crv: "P-256", x }), "{}")),
    ).toBe(refused);
    expect(
      reason(unsigned(header({ kty: "OKP", crv: "Ed25519", x: 43 }), "{}")),
    ).toBe(refused);
    expect(reason(unsigned(header([x]), "{}"))).toBe(
      "the DPoP proof is refused: its jwk is missing",
    );
    expect(
      reason(unsigned(header({ kty: "EC", crv: "P-256", x, y, d: x }), "{}")),
    ).toBe("the DPoP proof is refused: its jwk holds a private key");
    // A complete public key gets as far as its signature.
    expect(
      reason(unsigned(header({ kty: "EC", crv: "P-256", x, y }), "{}")),
    ).toBe(
      "the DPoP proof is refused: its signature does not verify with its jwk",
    );
  });
});

describe("verifyClientAssertion reads aud as JSON", () => {
  it("passes over entries of aud that are not strings", async () => {
    const { pair, publicKey } = await freshPair("P-256");
    const now = NOW / 1000;
    const make = async (aud: object | string | number) => {
      const input = `${toBase64Url(Buffer.from(JSON.stringify({ alg: "ES256" })))}.${toBase64Url(Buffer.from(JSON.stringify({ iss: "c", sub: "c", aud, iat: now, exp: now + 60, jti: "j1" })))}`;
      const sig = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        Buffer.from(input),
      );
      return `${input}.${toBase64Url(new Uint8Array(sig))}`;
    };
    const verify = async (aud: object | string | number) =>
      verifyClientAssertion(await make(aud), {
        clientId: "c",
        audience: TOKEN_URL,
        keys: [{ keyId: "k1", key: publicKey }],
        now: NOW,
      });
    expect((await verify([42, { url: TOKEN_URL }, TOKEN_URL])).ok).toBe(true);
    expect((await verify([42, { url: TOKEN_URL }])).reason).toBe(
      "the client assertion is refused: its aud is not this server",
    );
    expect((await verify(42)).reason).toBe(
      "the client assertion is refused: its aud is not this server",
    );
  });
});

describe("serializeSignatureInput's parameters", () => {
  it("keeps the order of params' keys and leaves out unknown and undefined ones", () => {
    expect(
      serializeSignatureInput({
        components: ["@method"],
        params: {
          keyid: "k1",
          expires: 1_700_000_060,
          nonce: undefined,
          created: 1_700_000_000,
        },
      }),
    ).toBe('("@method");keyid="k1";expires=1700000060;created=1700000000');
    const withExtra = { keyid: "k1", label: "not a parameter" };
    expect(serializeSignatureInput({ components: [], params: withExtra })).toBe(
      '();keyid="k1"',
    );
  });

  it("checks each parameter's type, as a JavaScript caller may pass any", () => {
    const created: unknown = "1700000000";
    const keyid: unknown = 7;
    expect(() =>
      // @ts-expect-error -- a JavaScript caller's wrong type
      serializeSignatureInput({ components: [], params: { created } }),
    ).toThrow(
      'the parameter created must be a whole number of seconds since the epoch, not "1700000000"',
    );
    expect(() =>
      serializeSignatureInput({ components: [], params: { created: -1 } }),
    ).toThrow(
      "the parameter created must be a whole number of seconds since the epoch, not -1",
    );
    expect(() =>
      // @ts-expect-error -- a JavaScript caller's wrong type
      serializeSignatureInput({ components: [], params: { keyid } }),
    ).toThrow("the parameter keyid must be a string");
  });
});
