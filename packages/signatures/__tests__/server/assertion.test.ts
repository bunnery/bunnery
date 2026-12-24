/** Client assertions: made by `createClientAssertion()`, checked by `verifyClientAssertion()`, and each refusal. */
import { Buffer } from "node:buffer";
import { describe, expect, it } from "bun:test";
import { createClientAssertion } from "../../lib";
import { toBase64Url } from "../../lib/bytes";
import { verifyClientAssertion } from "../../lib/server";
import { freshPair } from "../fixtures/keys";

const NOW = 1_700_000_000_000;
const TOKEN_URL = "https://api.example.com/oauth/token";

describe("createClientAssertion and verifyClientAssertion", () => {
  for (const kind of ["Ed25519", "P-256"] as const)
    it(`round-trips on ${kind}`, async () => {
      const { pair, publicKey } = await freshPair(kind);
      const assertion = await createClientAssertion({
        key: pair.privateKey,
        clientId: "orders-app",
        audience: TOKEN_URL,
        keyId: "k1",
        now: NOW,
      });
      const [header, payload] = assertion
        .split(".")
        .slice(0, 2)
        .map(
          (part) =>
            JSON.parse(Buffer.from(part, "base64url").toString()) as Record<
              string,
              unknown
            >,
        ) as [Record<string, unknown>, Record<string, unknown>];
      expect(header).toEqual({
        alg: kind === "Ed25519" ? "EdDSA" : "ES256",
        typ: "JWT",
        kid: "k1",
      });
      expect(payload).toMatchObject({
        iss: "orders-app",
        sub: "orders-app",
        aud: TOKEN_URL,
        iat: NOW / 1000,
        exp: NOW / 1000 + 60,
      });
      expect(payload.jti).toMatch(/^[\w-]{22}$/);
      const result = verifyClientAssertion(assertion, {
        clientId: "orders-app",
        audience: TOKEN_URL,
        keys: [{ keyId: "k1", key: publicKey }],
        now: NOW,
      });
      expect(result).toEqual({
        ok: true,
        keyId: "k1",
        jti: payload.jti as string,
        exp: NOW / 1000 + 60,
        reason: undefined,
      });
    });

  it("without a kid, tries each key; with one, only the key it names", async () => {
    const a = await freshPair("Ed25519");
    const b = await freshPair("Ed25519");
    const keys = [
      { keyId: "a", key: a.publicKey },
      { keyId: "b", key: b.publicKey },
    ];
    const bare = await createClientAssertion({
      key: b.pair.privateKey,
      clientId: "c",
      audience: TOKEN_URL,
      now: NOW,
    });
    expect(
      verifyClientAssertion(bare, {
        clientId: "c",
        audience: TOKEN_URL,
        keys,
        now: NOW,
      }).keyId,
    ).toBe("b");
    const wrongKid = await createClientAssertion({
      key: b.pair.privateKey,
      clientId: "c",
      audience: TOKEN_URL,
      keyId: "a",
      now: NOW,
    });
    expect(
      verifyClientAssertion(wrongKid, {
        clientId: "c",
        audience: TOKEN_URL,
        keys,
        now: NOW,
      }).reason,
    ).toBe(
      "the client assertion is refused: its signature does not verify with the client's keys",
    );
    const unknownKid = await createClientAssertion({
      key: b.pair.privateKey,
      clientId: "c",
      audience: TOKEN_URL,
      keyId: "z",
      now: NOW,
    });
    expect(
      verifyClientAssertion(unknownKid, {
        clientId: "c",
        audience: TOKEN_URL,
        keys,
        now: NOW,
      }).reason,
    ).toBe(
      "the client assertion is refused: its kid names no key of the client",
    );
  });

  it("refuses each claim that is wrong", async () => {
    const { pair, publicKey } = await freshPair("P-256");
    const keys = [{ keyId: "k1", key: publicKey }];
    /** An assertion over exactly these claims. */
    const make = async (claims: object, header: object = { alg: "ES256" }) => {
      const input = `${toBase64Url(Buffer.from(JSON.stringify(header)))}.${toBase64Url(Buffer.from(JSON.stringify(claims)))}`;
      const sig = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        Buffer.from(input),
      );
      return `${input}.${toBase64Url(new Uint8Array(sig))}`;
    };
    const now = NOW / 1000;
    const good = {
      iss: "c",
      sub: "c",
      aud: [TOKEN_URL, "https://issuer.example.com"],
      iat: now,
      exp: now + 60,
      jti: "j1",
    };
    const reason = async (
      claims: object,
      options: object = {},
      header?: object,
    ) =>
      verifyClientAssertion(await make({ ...good, ...claims }, header), {
        clientId: "c",
        audience: ["https://issuer.example.com"],
        keys,
        now: NOW,
        ...options,
      }).reason;
    expect(await reason({})).toBeUndefined();
    const cases: [object, string, object?][] = [
      [{ sub: "d" }, "its iss and sub must be the client id"],
      [{ iss: "d" }, "its iss and sub must be the client id"],
      [{ aud: "https://elsewhere.example.com" }, "its aud is not this server"],
      [{ exp: "soon" }, "its exp is not a number"],
      [{ exp: now - 31, iat: now - 60 }, "it has expired"],
      [{ iat: now + 31 }, "its iat is not a time in the past"],
      [{ nbf: now + 31 }, "it is not valid yet"],
      [{ exp: now + 301 }, "it may live at most 300 seconds"],
      [
        { iat: undefined, exp: now + 120 },
        "it may live at most 60 seconds",
        { maxLifetime: 60 },
      ],
      [{ jti: undefined }, "its jti must have 1 to 128 characters"],
      [{ jti: "j".repeat(129) }, "its jti must have 1 to 128 characters"],
    ];
    for (const [claims, message, options] of cases)
      expect(await reason(claims, options), message).toBe(
        `the client assertion is refused: ${message}`,
      );
    expect(await reason({}, {}, { alg: "none" })).toBe(
      'the client assertion is refused: its alg is not "EdDSA" or "ES256"',
    );
    expect(await reason({}, {}, { alg: "EdDSA" })).toBe(
      "the client assertion is refused: its signature does not verify with the client's keys",
    );
    expect(
      verifyClientAssertion(undefined, {
        clientId: "c",
        audience: TOKEN_URL,
        keys,
      }).reason,
    ).toBe("the client assertion is refused: there is none");
  });

  it("refuses a lifetime over 300 seconds when making one", async () => {
    const { pair } = await freshPair("Ed25519");
    await expect(
      createClientAssertion({
        key: pair.privateKey,
        clientId: "c",
        audience: TOKEN_URL,
        lifetime: 301,
      }),
    ).rejects.toThrow(
      "lifetime must be a whole number of seconds from 1 to 300, not 301",
    );
    await expect(
      createClientAssertion({
        key: pair.privateKey,
        clientId: "",
        audience: TOKEN_URL,
      }),
    ).rejects.toThrow("clientId must be");
  });
});
