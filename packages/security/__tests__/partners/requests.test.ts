/**
 * `partnerVerification().requests()`: each check in its order, a passing
 * call and, for each row, one change that fails exactly that row with
 * exactly its code.
 */
import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { jwkThumbprint } from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";
import type { PartnerClient } from "../../lib/partners/index";
import { partnerVerification } from "../../lib/partners/index";
import {
  app,
  client,
  deliver,
  DPOP_KEY,
  DPOP_KEY_2,
  HMAC_SECRET,
  ORIGIN,
  PARTNER_IP,
  problem,
  verified,
  proof,
  send,
  SIGNING,
  SIGNING_2,
  signed,
  THUMBPRINT_A,
  THUMBPRINT_B,
} from "./fixtures";

const BEARER = { authorization: "Bearer tok-1" };
const TOKENS = { "tok-1": { clientId: "acme-orders" } };

/** A registry of one client. */
const only = (c: PartnerClient) => (id: string) =>
  id === c.id ? c : undefined;

afterEach(() => {
  setSystemTime();
});

describe("a call that passes", () => {
  it("goes on, and partnerOf reads the client, the key id, the address and the binding", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, { headers: BEARER });
    expect(response.status).toBe(200);
    expect(await verified(response)).toEqual({
      client: "acme-orders",
      keyId: "k1",
      address: PARTNER_IP,
      binding: "none",
    });
  });

  it("signs with a body: the digest and the content type are covered", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, {
      method: "POST",
      body: '{"order":1}',
      headers: BEARER,
    });
    expect(response.status).toBe(200);
  });

  it("verifies an HMAC-signed call", async () => {
    const hmac = client({
      requestSigning: {
        alg: "hmac-sha256",
        secrets: [{ keyId: "h1", secret: HMAC_SECRET }],
      },
    });
    const { router } = app(only(hmac), TOKENS);
    const ok = await send(router, {
      headers: BEARER,
      sign: { alg: "hmac-sha256", key: HMAC_SECRET, keyId: "h1" },
    });
    expect(ok.status).toBe(200);
    expect((await verified(ok)).keyId).toBe("h1");
  });

  it("normalises an IPv4-mapped peer", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, {
      headers: BEARER,
      from: `::ffff:${PARTNER_IP}`,
    });
    expect((await verified(response)).address).toBe(PARTNER_IP);
  });
});

describe("0. the token", () => {
  it("token-missing without one, with both challenges", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router);
    expect(response.status).toBe(401);
    expect((await problem(response)).code).toBe("token-missing");
    expect(response.headers.get("www-authenticate")).toBe(
      'Bearer, DPoP algs="EdDSA ES256"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toStartWith(
      "application/problem+json",
    );
  });

  it("token-invalid for one the app does not know, with invalid_token", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, {
      headers: { authorization: "Bearer forged" },
    });
    expect((await problem(response)).code).toBe("token-invalid");
    expect(response.headers.get("www-authenticate")).toBe(
      'Bearer error="invalid_token"',
    );
  });
});

describe("0b. the client", () => {
  it("client-unknown for a token of a client the registry lacks", async () => {
    const { router } = app(only(client()), {
      "tok-1": { clientId: "someone-else" },
    });
    expect((await problem(await send(router, { headers: BEARER }))).code).toBe(
      "client-unknown",
    );
  });

  it("client-unknown when the registry answers another client", async () => {
    const { router } = app(() => client({ id: "other" }), TOKENS);
    expect((await problem(await send(router, { headers: BEARER }))).code).toBe(
      "client-unknown",
    );
  });

  it("client-inactive for a client switched off, even with a live token", async () => {
    const { router } = app(only(client({ active: false })), TOKENS);
    const response = await send(router, { headers: BEARER });
    expect(response.status).toBe(401);
    expect((await problem(response)).code).toBe("client-inactive");
  });
});

describe("0c. the floor", () => {
  const bearerOnly = client({ requestSigning: { alg: "off" } });

  it("refuses a bearer-only client with floor: always, and logs it once", async () => {
    const { router, events } = app(only(bearerOnly), TOKENS, {
      floor: "always",
    });
    for (let i = 0; i < 2; i++) {
      const response = await send(router, { headers: BEARER, sign: false });
      expect((await problem(response)).code).toBe("client-below-floor");
    }
    const logged = events.filter((event) => event.level === "error");
    expect(logged).toHaveLength(1);
    expect(logged[0]?.fields).toMatchObject({ client: "acme-orders" });
  });

  it("accepts it with floor: off (the control)", async () => {
    const { router } = app(only(bearerOnly), TOKENS, { floor: "off" });
    expect((await send(router, { headers: BEARER, sign: false })).status).toBe(
      200,
    );
  });

  it("is on by default when NODE_ENV is production, and off otherwise", async () => {
    const saved = Bun.env.NODE_ENV;
    try {
      Bun.env.NODE_ENV = "production";
      const prod = app(only(bearerOnly), TOKENS, { floor: undefined });
      expect(
        (
          await problem(
            await send(prod.router, { headers: BEARER, sign: false }),
          )
        ).code,
      ).toBe("client-below-floor");
      Bun.env.NODE_ENV = "development";
      const dev = app(only(bearerOnly), TOKENS, { floor: undefined });
      expect(
        (await send(dev.router, { headers: BEARER, sign: false })).status,
      ).toBe(200);
    } finally {
      Bun.env.NODE_ENV = saved;
    }
  });

  it("counts DPoP and a client certificate as above it", async () => {
    for (const c of [
      client({
        requestSigning: { alg: "off" },
        tokenBinding: { mode: "dpop" },
      }),
      client({
        requestSigning: { alg: "off" },
        clientAuth: {
          method: "tls_client_auth",
          thumbprints: [{ keyId: "c1", thumbprint: THUMBPRINT_A }],
        },
      }),
    ]) {
      const { router } = app(only(c), TOKENS, { floor: "always" });
      const response = await send(router, { headers: BEARER, sign: false });
      expect((await problem(response)).code).not.toBe("client-below-floor");
    }
  });
});

describe("1. the IP allowlist", () => {
  const listed = client({ ipAllowlist: ["198.51.100.0/24"] });

  it("403 address-not-allowed from elsewhere, 200 from a listed address", async () => {
    const { router } = app(only(listed), TOKENS);
    const refused = await send(router, { headers: BEARER });
    expect(refused.status).toBe(403);
    expect((await problem(refused)).code).toBe("address-not-allowed");
    expect(refused.headers.get("www-authenticate")).toBeNull();
    expect(
      (await send(router, { headers: BEARER, from: "198.51.100.4" })).status,
    ).toBe(200);
  });

  it("ignores X-Forwarded-For without proxies, even when the router trusts every proxy", async () => {
    const { router } = app(only(listed), TOKENS, {}, { trustProxy: true });
    const response = await send(router, {
      headers: { ...BEARER, "x-forwarded-for": "198.51.100.4" },
      from: "10.0.0.1",
    });
    expect((await problem(response)).code).toBe("address-not-allowed");
  });

  it("reads X-Forwarded-For from a listed proxy (the control), and only from one", async () => {
    const { router } = app(only(listed), TOKENS, { proxies: ["10.0.0.0/8"] });
    const forwarded = { ...BEARER, "x-forwarded-for": "198.51.100.4" };
    const viaProxy = await send(router, {
      headers: forwarded,
      from: "10.0.0.1",
    });
    expect(viaProxy.status).toBe(200);
    expect((await verified(viaProxy)).address).toBe("198.51.100.4");
    const direct = await send(router, { headers: forwarded, from: PARTNER_IP });
    expect((await problem(direct)).code).toBe("address-not-allowed");
  });
});

describe("2. the certificate binding", () => {
  const bound = client({
    requestSigning: { alg: "off" },
    clientAuth: {
      method: "tls_client_auth",
      thumbprints: [{ keyId: "c1", thumbprint: THUMBPRINT_A }],
    },
    tokenBinding: { mode: "certificate" },
  });
  const tokens = {
    "tok-1": {
      clientId: "acme-orders",
      confirmation: { "x5t#S256": THUMBPRINT_A },
    },
  };

  it("passes with the certificate the token is bound to", async () => {
    const { router } = app(only(bound), tokens);
    const response = await send(router, {
      headers: { ...BEARER, "x-test-certificate": THUMBPRINT_A },
      sign: false,
    });
    expect(response.status).toBe(200);
    expect((await verified(response)).binding).toBe("certificate");
  });

  it("certificate-missing without one", async () => {
    const { router } = app(only(bound), tokens);
    const response = await send(router, { headers: BEARER, sign: false });
    expect((await problem(response)).code).toBe("certificate-missing");
    expect(response.headers.get("www-authenticate")).toBe(
      'Bearer error="invalid_token"',
    );
  });

  it("certificate-binding-mismatch with another, or one whose thumbprint is unknown", async () => {
    const { router } = app(only(bound), tokens);
    for (const certificate of [THUMBPRINT_B, "listener"]) {
      const response = await send(router, {
        headers: { ...BEARER, "x-test-certificate": certificate },
        sign: false,
      });
      expect((await problem(response)).code).toBe(
        "certificate-binding-mismatch",
      );
    }
  });

  it("certificate-binding-mismatch for an unbound token of a client that binds", async () => {
    const { router } = app(only(bound), TOKENS);
    const response = await send(router, {
      headers: { ...BEARER, "x-test-certificate": THUMBPRINT_A },
      sign: false,
    });
    expect((await problem(response)).code).toBe("certificate-binding-mismatch");
  });

  it("checks a token that carries x5t#S256 even when the client does not bind", async () => {
    const { router } = app(only(client()), tokens);
    const response = await send(router, {
      headers: { ...BEARER, "x-test-certificate": THUMBPRINT_B },
    });
    expect((await problem(response)).code).toBe("certificate-binding-mismatch");
  });
});

const jkt = await jwkThumbprint(
  await crypto.subtle.exportKey("jwk", DPOP_KEY.publicKey),
);

describe("3. DPoP", () => {
  const dpop = client({
    requestSigning: { alg: "off" },
    tokenBinding: { mode: "dpop" },
  });
  const tokens = {
    "tok-1": {
      clientId: "acme-orders",
      confirmation: { jkt },
      issuedAt: Date.now(),
    },
  };
  const as = (value: string) => ({ authorization: `DPoP ${value}` });

  it("passes with a proof made with the token's key", async () => {
    const { router } = app(only(dpop), tokens);
    const response = await send(router, {
      headers: { ...as("tok-1"), dpop: await proof("tok-1") },
      sign: false,
    });
    expect(response.status).toBe(200);
    expect((await verified(response)).binding).toBe("dpop");
  });

  it("passes when the URL has a query, which htu leaves out", async () => {
    const { router } = app(only(dpop), tokens);
    const response = await send(router, {
      path: "/partner/orders?page=2",
      headers: { ...as("tok-1"), dpop: await proof("tok-1") },
      sign: false,
    });
    expect(response.status).toBe(200);
  });

  it("dpop-required for a bound token sent as Bearer", async () => {
    const { router } = app(only(dpop), tokens);
    const response = await send(router, {
      headers: { ...BEARER, dpop: await proof("tok-1") },
      sign: false,
    });
    expect((await problem(response)).code).toBe("dpop-required");
    expect(response.headers.get("www-authenticate")).toBe(
      'DPoP error="invalid_token", algs="EdDSA ES256"',
    );
  });

  it("dpop-proof-invalid without a proof, for another path, or for another method", async () => {
    const { router } = app(only(dpop), tokens);
    for (const headers of [
      as("tok-1"),
      {
        ...as("tok-1"),
        dpop: await proof("tok-1", { path: "/partner/other" }),
      },
      { ...as("tok-1"), dpop: await proof("tok-1", { method: "POST" }) },
      { ...as("tok-1"), dpop: await proof("another-token") },
    ]) {
      const response = await send(router, { headers, sign: false });
      expect((await problem(response)).code).toBe("dpop-proof-invalid");
      expect(response.headers.get("www-authenticate")).toBe(
        'DPoP error="invalid_dpop_proof", algs="EdDSA ES256"',
      );
    }
  });

  it("dpop-proof-invalid for a proof whose jwk holds the private key", async () => {
    const { router } = app(only(dpop), tokens);
    const privateJwk = await crypto.subtle.exportKey(
      "jwk",
      DPOP_KEY.privateKey,
    );
    const header = { typ: "dpop+jwt", alg: "ES256", jwk: privateJwk };
    const claims = {
      jti: crypto.randomUUID(),
      htm: "GET",
      htu: `${ORIGIN}/partner/orders`,
      iat: Math.floor(Date.now() / 1000),
      ath: new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode("tok-1"),
        ),
      ).toBase64({ alphabet: "base64url", omitPadding: true }),
    };
    const encode = (value: unknown) =>
      new TextEncoder()
        .encode(JSON.stringify(value))
        .toBase64({ alphabet: "base64url", omitPadding: true });
    const input = `${encode(header)}.${encode(claims)}`;
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        DPOP_KEY.privateKey,
        new TextEncoder().encode(input),
      ),
    ).toBase64({ alphabet: "base64url", omitPadding: true });
    const response = await send(router, {
      headers: { ...as("tok-1"), dpop: `${input}.${signature}` },
      sign: false,
    });
    const body = await problem(response);
    expect(body.code).toBe("dpop-proof-invalid");
    expect(body.detail).toContain("private");
  });

  it("dpop-key-mismatch for a proof made with another key", async () => {
    const { router } = app(only(dpop), tokens);
    const response = await send(router, {
      headers: {
        ...as("tok-1"),
        dpop: await proof("tok-1", { key: DPOP_KEY_2 }),
      },
      sign: false,
    });
    expect((await problem(response)).code).toBe("dpop-key-mismatch");
    expect(response.headers.get("www-authenticate")).toBe(
      'DPoP error="invalid_token", algs="EdDSA ES256"',
    );
  });

  it("dpop-key-mismatch for an unbound token of a client that binds", async () => {
    const { router } = app(only(dpop), {
      "tok-1": { clientId: "acme-orders" },
    });
    const response = await send(router, {
      headers: { ...as("tok-1"), dpop: await proof("tok-1") },
      sign: false,
    });
    expect((await problem(response)).code).toBe("dpop-key-mismatch");
  });

  it("dpop-token-predates-requirement for a token issued before since", async () => {
    const since = Date.now();
    const required = client({
      requestSigning: { alg: "off" },
      tokenBinding: { mode: "dpop", since },
    });
    const { router } = app(only(required), {
      "tok-1": {
        clientId: "acme-orders",
        confirmation: { jkt },
        issuedAt: since - 1,
      },
      "tok-2": {
        clientId: "acme-orders",
        confirmation: { jkt },
        issuedAt: since,
      },
    });
    const old = await send(router, {
      headers: { ...as("tok-1"), dpop: await proof("tok-1") },
      sign: false,
    });
    expect((await problem(old)).code).toBe("dpop-token-predates-requirement");
    const fresh = await send(router, {
      headers: { ...as("tok-2"), dpop: await proof("tok-2") },
      sign: false,
    });
    expect(fresh.status).toBe(200);
  });

  it("dpop-replay for a proof used twice", async () => {
    const { router } = app(only(dpop), tokens);
    const headers = { ...as("tok-1"), dpop: await proof("tok-1") };
    expect((await send(router, { headers, sign: false })).status).toBe(200);
    const again = await send(router, { headers, sign: false });
    expect((await problem(again)).code).toBe("dpop-replay");
  });

  it("checks a token that carries jkt even when the client does not bind", async () => {
    const { router } = app(only(client()), tokens);
    const response = await send(router, { headers: BEARER });
    expect((await problem(response)).code).toBe("dpop-required");
  });
});

describe("4. the request signature", () => {
  it("signature-missing when unsigned", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, { headers: BEARER, sign: false });
    const body = await problem(response);
    expect(body.code).toBe("signature-missing");
    expect(body.detail).toStartWith(
      "The request signature is not valid (missing)",
    );
    expect(response.headers.get("www-authenticate")).toBeNull();
  });

  it("signature-malformed for a field that does not parse", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, {
      headers: BEARER,
      tamper: (request) => {
        request.headers.set("signature-input", 'sig1=("@method";created=1');
        return request;
      },
    });
    expect((await problem(response)).code).toBe("signature-malformed");
  });

  it("signature-components when the policy's component is not covered", async () => {
    const strict = client({
      requestSigning: {
        alg: "ed25519",
        keys: [{ keyId: "k1", jwk: SIGNING.jwk }],
        components: ["authorization"],
      },
    });
    const { router } = app(only(strict), TOKENS);
    expect((await problem(await send(router, { headers: BEARER }))).code).toBe(
      "signature-components",
    );
    const covered = await send(router, {
      headers: BEARER,
      sign: { components: ["authorization"] },
    });
    expect(covered.status).toBe(200);
  });

  it("a route's own components are required too; an unsigned client is refused there", async () => {
    const route = { components: ["x-request-id"] };
    const { router } = app(only(client()), TOKENS, {}, {}, route);
    const short = await send(router, {
      headers: { ...BEARER, "x-request-id": "r-1" },
    });
    const body = await problem(short);
    expect(body.code).toBe("signature-components");
    // The control: covering it passes.
    const covered = await send(router, {
      headers: { ...BEARER, "x-request-id": "r-1" },
      sign: { components: ["x-request-id"] },
    });
    expect(covered.status).toBe(200);
    // Without the route's option the same short call passes.
    const plain = app(only(client()), TOKENS);
    expect(
      (
        await send(plain.router, {
          headers: { ...BEARER, "x-request-id": "r-1" },
        })
      ).status,
    ).toBe(200);
    // A client that does not sign, on that route.
    const unsigned = client({ requestSigning: { alg: "off" } });
    const off = app(only(unsigned), TOKENS, { floor: "off" }, {}, route);
    const refused = await problem(
      await send(off.router, { headers: BEARER, sign: false }),
    );
    expect(refused.code).toBe("signature-components");
    expect(refused.detail).toContain("x-request-id");
  });

  it("requests() refuses components it cannot check", () => {
    const partners = partnerVerification({
      clients: () => undefined,
      token: () => undefined,
      publicOrigin: ORIGIN,
      replay: memoryReplayStore(),
    });
    for (const options of [
      { components: ["X-Request-Id"] },
      { components: ["@signature-params"] },
      { components: "x-request-id" },
      { components: Array.from({ length: 17 }, (_, i) => `h${i}`) },
      { component: ["x-request-id"] },
      null,
    ])
      expect(() => partners.requests(options as never)).toThrow(
        "partnerVerification().requests():",
      );
    expect(partners.requests({})).toBe(partners.requests());
    expect(partners.requests({ components: [] })).toBe(partners.requests());
  });

  it("signature-algorithm when alg names another", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, {
      headers: BEARER,
      tamper: (request) => {
        const input = request.headers.get("signature-input") as string;
        request.headers.set("signature-input", `${input};alg="hmac-sha256"`);
        return request;
      },
    });
    expect((await problem(response)).code).toBe("signature-algorithm");
  });

  it("signature-window at the edges of the skew", async () => {
    const { router } = app(only(client()), TOKENS);
    // A whole second, so the window's edges fall on the second.
    const now = Math.floor(Date.now() / 1000) * 1000;
    // Signed 60 s ago with a 60 s lifetime: expired just now, within the 30 s skew.
    const signedAt = now - 60_000;
    setSystemTime(new Date(now + 30_000));
    expect(
      (await send(router, { headers: BEARER, sign: { now: signedAt } })).status,
    ).toBe(200);
    setSystemTime(new Date(now + 31_000));
    const late = await send(router, {
      headers: BEARER,
      sign: { now: signedAt },
    });
    expect((await problem(late)).code).toBe("signature-window");
    setSystemTime(new Date(now));
    const early = await send(router, {
      headers: BEARER,
      sign: { now: now + 31_000 },
    });
    expect((await problem(early)).code).toBe("signature-window");
  });

  it("signature-unknown-key for a key id the client does not have, or another algorithm's", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, {
      headers: BEARER,
      sign: { keyId: "k9" },
    });
    expect((await problem(response)).code).toBe("signature-unknown-key");
  });

  it("signature-invalid for another key's signature", async () => {
    const { router } = app(only(client()), TOKENS);
    const response = await send(router, {
      headers: BEARER,
      sign: { key: SIGNING_2.pair.privateKey },
    });
    expect((await problem(response)).code).toBe("signature-invalid");
  });

  it("signature-digest for a body other than the one signed", async () => {
    const { router } = app(only(client()), TOKENS);
    const call = {
      method: "POST",
      body: '{"order":1}',
      headers: BEARER,
    };
    expect((await send(router, call)).status).toBe(200);
    const swapped = await send(router, { ...call, sentBody: '{"order":2}' });
    expect((await problem(swapped)).code).toBe("signature-digest");
  });

  it("signature-replay for a call sent twice", async () => {
    const { router } = app(only(client()), TOKENS);
    const request = await signed({ headers: BEARER });
    expect((await deliver(router, request)).status).toBe(200);
    const again = await deliver(router, request);
    const body = await problem(again);
    expect(body.code).toBe("signature-replay");
    expect(body.detail).toBe(
      "The request signature is not valid (replay): its nonce was already used.",
    );
  });
});
