/**
 * DPoP proofs: RFC 9449's own examples verify (ES256 as raw r||s, with a
 * DER reading as the control), proofs made by `createDpopProof()` verify
 * on both curves, and each check refuses what it should.
 */
import { Buffer } from "node:buffer";
import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { createDpopProof, jwkThumbprint } from "../../lib";
import { toBase64Url } from "../../lib/bytes";
import { verifyDpopProof } from "../../lib/server";
import { freshPair } from "../fixtures/keys";
import { FIGURE_13, FIGURE_5 } from "../fixtures/rfc9449";

const NOW = 1_700_000_000_000;
const URL_ = "https://api.example.com/orders";

/** A proof's three parts, decoded where JSON. */
function parts(proof: string) {
  const [header, payload, signature] = proof.split(".") as [
    string,
    string,
    string,
  ];
  const json = (part: string) =>
    JSON.parse(Buffer.from(part, "base64url").toString()) as Record<
      string,
      unknown
    >;
  return {
    header: json(header),
    payload: json(payload),
    signature,
    raw: [header, payload],
  };
}

/** A proof with its header or payload replaced, keeping the signature. */
function tamper(
  proof: string,
  edit: { header?: object; payload?: object },
): string {
  const p = parts(proof);
  const enc = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${edit.header ? enc({ ...p.header, ...edit.header }) : p.raw[0]}.${edit.payload ? enc({ ...p.payload, ...edit.payload }) : p.raw[1]}.${p.signature}`;
}

describe("verifyDpopProof on RFC 9449's examples", () => {
  it("Figure 5 verifies at the token endpoint", () => {
    const result = verifyDpopProof(FIGURE_5.proof, {
      method: FIGURE_5.method,
      url: FIGURE_5.url,
      now: FIGURE_5.iat * 1000,
    });
    expect(result).toEqual({
      ok: true,
      jkt: FIGURE_13.jkt,
      jti: FIGURE_5.jti,
      iat: FIGURE_5.iat,
      code: undefined,
      reason: undefined,
    });
  });

  it("Figure 13 verifies with its access token and the token's jkt", () => {
    const result = verifyDpopProof(FIGURE_13.proof, {
      method: FIGURE_13.method,
      url: FIGURE_13.url,
      accessToken: FIGURE_13.accessToken,
      jkt: FIGURE_13.jkt,
      now: FIGURE_13.iat * 1000 + 60_000,
    });
    expect(result.ok).toBe(true);
  });

  it("negative control: node:crypto's default DER reading refuses the same ES256 signature", () => {
    const p = parts(FIGURE_13.proof);
    const key = createPublicKey({ key: p.header.jwk as never, format: "jwk" });
    const input = Buffer.from(p.raw.join("."));
    const signature = Buffer.from(p.signature, "base64url");
    expect(verify("sha256", input, key, signature)).toBe(false);
    expect(
      verify("sha256", input, { key, dsaEncoding: "ieee-p1363" }, signature),
    ).toBe(true);
  });

  it("refuses Figure 13 for another token, another key, another URL or method, or out of time", () => {
    const base = {
      method: "GET",
      url: FIGURE_13.url,
      accessToken: FIGURE_13.accessToken,
      now: FIGURE_13.iat * 1000,
    };
    expect(
      verifyDpopProof(FIGURE_13.proof, { ...base, accessToken: "other" })
        .reason,
    ).toBe(
      "the DPoP proof is refused: its ath is not the hash of the access token",
    );
    const mismatch = verifyDpopProof(FIGURE_13.proof, {
      ...base,
      jkt: "x".repeat(43),
    });
    expect(mismatch.code).toBe("dpop-key-mismatch");
    expect(
      verifyDpopProof(FIGURE_13.proof, {
        ...base,
        url: "https://resource.example.org/other",
      }).code,
    ).toBe("dpop-proof-invalid");
    expect(
      verifyDpopProof(FIGURE_13.proof, { ...base, method: "POST" }).code,
    ).toBe("dpop-proof-invalid");
    expect(
      verifyDpopProof(FIGURE_13.proof, {
        ...base,
        now: (FIGURE_13.iat + 301) * 1000,
      }).ok,
    ).toBe(false);
    expect(
      verifyDpopProof(FIGURE_13.proof, {
        ...base,
        now: (FIGURE_13.iat - 31) * 1000,
      }).ok,
    ).toBe(false);
    expect(
      verifyDpopProof(FIGURE_13.proof, {
        ...base,
        now: (FIGURE_13.iat - 30) * 1000,
      }).ok,
    ).toBe(true);
  });

  it("compares htu after URL normalisation, query and fragment aside", () => {
    const result = verifyDpopProof(FIGURE_13.proof, {
      method: "GET",
      url: "https://Resource.Example.org:443/protectedresource?page=2#top",
      accessToken: FIGURE_13.accessToken,
      now: FIGURE_13.iat * 1000,
    });
    expect(result.ok).toBe(true);
  });
});

describe("createDpopProof and verifyDpopProof", () => {
  for (const kind of ["Ed25519", "P-256"] as const)
    it(`round-trips on ${kind} with a non-extractable private key`, async () => {
      const { pair } = await freshPair(kind);
      const proof = await createDpopProof({
        key: pair,
        method: "POST",
        url: `${URL_}?x=1#f`,
        accessToken: "tok",
        now: NOW,
      });
      const p = parts(proof);
      expect(p.header.typ).toBe("dpop+jwt");
      expect(p.header.alg).toBe(kind === "Ed25519" ? "EdDSA" : "ES256");
      expect(Object.keys(p.header.jwk as object).sort()).toEqual(
        kind === "Ed25519" ? ["crv", "kty", "x"] : ["crv", "kty", "x", "y"],
      );
      expect(p.payload.htu).toBe(URL_);
      expect(p.payload.iat).toBe(NOW / 1000);
      expect(p.payload.ath).toBe(
        Buffer.from(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode("tok"),
          ),
        ).toString("base64url"),
      );
      const jkt = await jwkThumbprint(p.header.jwk as never);
      const result = verifyDpopProof(proof, {
        method: "POST",
        url: URL_,
        accessToken: "tok",
        jkt,
        now: NOW,
      });
      expect(result.ok).toBe(true);
      expect(result.jkt).toBe(jkt);
    });

  it("refuses a malformed proof, a wrong typ or alg, a private or foreign key, a forged signature, a long jti", async () => {
    const { pair } = await freshPair("Ed25519");
    const proof = await createDpopProof({
      key: pair,
      method: "GET",
      url: URL_,
      now: NOW,
    });
    const ok = { method: "GET", url: URL_, now: NOW };
    const reason = (value: string | null | undefined) =>
      verifyDpopProof(value, ok).reason;
    expect(reason(proof)).toBeUndefined();
    expect(reason(null)).toBe(
      "the DPoP proof is refused: the request has no DPoP header",
    );
    expect(reason(`${proof}, ${proof}`)).toBe(
      "the DPoP proof is refused: the request has more than one DPoP header",
    );
    expect(reason("a.b")).toBe(
      "the DPoP proof is refused: it is not one JWT of three parts",
    );
    expect(reason("a.b.c")).toBe(
      "the DPoP proof is refused: a part is not base64url JSON",
    );
    expect(reason("x".repeat(8193))).toBe(
      "the DPoP proof is refused: it is too long",
    );
    expect(reason(tamper(proof, { header: { typ: "JWT" } }))).toBe(
      'the DPoP proof is refused: its typ is not "dpop+jwt"',
    );
    expect(reason(tamper(proof, { header: { alg: "none" } }))).toBe(
      'the DPoP proof is refused: its alg is not "EdDSA" or "ES256"',
    );
    expect(reason(tamper(proof, { header: { alg: "ES256" } }))).toBe(
      "the DPoP proof is refused: its signature does not verify with its jwk",
    );
    const jwk = parts(proof).header.jwk as Record<string, string>;
    expect(
      reason(tamper(proof, { header: { jwk: { ...jwk, d: "AAAA" } } })),
    ).toBe("the DPoP proof is refused: its jwk holds a private key");
    expect(
      reason(
        tamper(proof, {
          header: { jwk: { kty: "RSA", n: "AQAB", e: "AQAB" } },
        }),
      ),
    ).toBe(
      "the DPoP proof is refused: its jwk is not an Ed25519 or a P-256 public key",
    );
    const { pair: other } = await freshPair("Ed25519");
    const otherJwk = await crypto.subtle.exportKey("jwk", other.publicKey);
    expect(
      reason(
        tamper(proof, {
          header: { jwk: { kty: "OKP", crv: "Ed25519", x: otherJwk.x } },
        }),
      ),
    ).toBe(
      "the DPoP proof is refused: its signature does not verify with its jwk",
    );
    expect(reason(tamper(proof, { payload: { jti: "j".repeat(129) } }))).toBe(
      "the DPoP proof is refused: its signature does not verify with its jwk",
    );
  });

  it("checks the claims only after the signature, and each claim in turn", async () => {
    const { pair } = await freshPair("P-256");
    const make = async (payload: object) => {
      // A proof signed over the claims given, to reach each claim check.
      const header = {
        typ: "dpop+jwt",
        alg: "ES256",
        jwk: await crypto.subtle
          .exportKey("jwk", pair.publicKey)
          .then((j) => ({ kty: j.kty, crv: j.crv, x: j.x, y: j.y })),
      };
      const input = `${toBase64Url(new TextEncoder().encode(JSON.stringify(header)))}.${toBase64Url(new TextEncoder().encode(JSON.stringify(payload)))}`;
      const sig = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        new TextEncoder().encode(input),
      );
      return `${input}.${toBase64Url(new Uint8Array(sig))}`;
    };
    const good = { jti: "j1", htm: "GET", htu: URL_, iat: NOW / 1000 };
    const reason = async (payload: object) =>
      verifyDpopProof(await make({ ...good, ...payload }), {
        method: "GET",
        url: URL_,
        now: NOW,
      }).reason;
    expect(await reason({})).toBeUndefined();
    expect(await reason({ jti: "" })).toBe(
      "the DPoP proof is refused: its jti must have 1 to 128 characters",
    );
    expect(await reason({ jti: "j".repeat(129) })).toBe(
      "the DPoP proof is refused: its jti must have 1 to 128 characters",
    );
    expect(await reason({ htm: "get" })).toBe(
      'the DPoP proof is refused: its htm is not "GET"',
    );
    expect(await reason({ htu: "not a url" })).toBe(
      'the DPoP proof is refused: its htu is not "https://api.example.com/orders"',
    );
    expect(await reason({ iat: "1" })).toBe(
      "the DPoP proof is refused: its iat is not a number",
    );
  });

  it("throws for options that are wrong, never for the proof", async () => {
    expect(() =>
      verifyDpopProof("x", { method: "GET", url: "/relative" }),
    ).toThrow(TypeError);
    expect(() =>
      verifyDpopProof("x", { method: "GET", url: URL_, maxAge: -1 }),
    ).toThrow(TypeError);
    const rsa = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      false,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    await expect(
      createDpopProof({ key: rsa, method: "GET", url: URL_ }),
    ).rejects.toThrow(
      "the key must be an Ed25519 or an ECDSA P-256 key, not RSASSA-PKCS1-v1_5",
    );
  });
});
