/**
 * What holds across the rows of `partnerVerification().requests()`: the
 * order, the replay claims last, a store that fails, rotation, the public
 * URL, the refusal styles, a change applying on the next call, and the
 * options refused at setup.
 */
import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { ConfigError } from "@bunnery/common";
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { jwkThumbprint } from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { partnerVerification } from "../../lib/partners/index";
import type {
  PartnerClient,
  PartnerVerificationOptions,
} from "../../lib/partners/index";
import {
  app,
  client,
  deliver,
  DPOP_KEY,
  INTERNAL,
  ORIGIN,
  problem,
  proof,
  send,
  SIGNING,
  SIGNING_2,
  signed,
  spyStore,
} from "./fixtures";

const BEARER = { authorization: "Bearer tok-1" };
const TOKENS = { "tok-1": { clientId: "acme-orders" } };
const only = (c: PartnerClient) => (id: string) =>
  id === c.id ? c : undefined;

afterEach(() => {
  setSystemTime();
});

describe("the order", () => {
  it("reports the earlier of two failing rows", async () => {
    // The address (1) and the signature (4) both fail: the address is reported.
    const listed = client({ ipAllowlist: ["198.51.100.0/24"] });
    const { router } = app(only(listed), TOKENS);
    expect(
      (await problem(await send(router, { headers: BEARER, sign: false })))
        .code,
    ).toBe("address-not-allowed");
    // The control: from a listed address, the signature is what fails.
    expect(
      (
        await problem(
          await send(router, {
            headers: BEARER,
            sign: false,
            from: "198.51.100.4",
          }),
        )
      ).code,
    ).toBe("signature-missing");
  });

  it("refuses a switched-off client before its signature", async () => {
    const { router } = app(only(client({ active: false })), TOKENS);
    expect(
      (await problem(await send(router, { headers: BEARER, sign: false })))
        .code,
    ).toBe("client-inactive");
  });
});

describe("the replay claims come last", () => {
  it("a call that fails a check claims nothing; the same call signed claims its nonce", async () => {
    const store = spyStore();
    const { router } = app(only(client()), TOKENS, { replay: store });
    const forged = await send(router, {
      headers: BEARER,
      sign: { key: SIGNING_2.pair.privateKey },
    });
    expect((await problem(forged)).code).toBe("signature-invalid");
    expect(store.claims).toEqual([]);
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    expect(store.claims).toHaveLength(1);
    expect(store.claims[0]).toMatch(/^sig:acme-orders:[\w-]{43}$/);
  });

  it("a DPoP call whose signature fails claims no jti", async () => {
    const jkt = await jwkThumbprint(
      await crypto.subtle.exportKey("jwk", DPOP_KEY.publicKey),
    );
    const store = spyStore();
    const both = client({ tokenBinding: { mode: "dpop" } });
    const { router } = app(
      only(both),
      { "tok-1": { clientId: "acme-orders", confirmation: { jkt } } },
      { replay: store },
    );
    const headers = { authorization: "DPoP tok-1", dpop: await proof("tok-1") };
    const forged = await send(router, {
      headers,
      sign: { key: SIGNING_2.pair.privateKey },
    });
    expect((await problem(forged)).code).toBe("signature-invalid");
    expect(store.claims).toEqual([]);
    const ok = await send(router, {
      headers: { ...headers, dpop: await proof("tok-1") },
    });
    expect(ok.status).toBe(200);
    expect(store.claims.map((id) => id.split(":")[0])).toEqual(["dpop", "sig"]);
  });
});

describe("a replay store that fails", () => {
  it("answers 503 replay-store-unavailable with Retry-After, never a pass, and logs at most every 10 s", async () => {
    const { router, events } = app(only(client()), TOKENS, {
      replay: {
        claim: () => {
          throw new Error("store down");
        },
      },
    });
    for (let i = 0; i < 2; i++) {
      const response = await send(router, { headers: BEARER });
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("5");
      expect((await problem(response)).code).toBe("replay-store-unavailable");
    }
    expect(events.filter((event) => event.level === "error")).toHaveLength(1);
  });

  it("answers 503 when an async store rejects", async () => {
    const { router } = app(only(client()), TOKENS, {
      replay: { claim: () => Promise.reject(new Error("timeout")) },
    });
    expect((await send(router, { headers: BEARER })).status).toBe(503);
  });

  it("answers 503 when the memory store is full", async () => {
    const { router } = app(only(client()), TOKENS, {
      replay: memoryReplayStore({ max: 1 }),
    });
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    const full = await send(router, { headers: BEARER });
    expect((await problem(full)).code).toBe("replay-store-unavailable");
  });
});

describe("rotation", () => {
  it("accepts both keys during the overlap, and the old one fails after its notAfter", async () => {
    const now = Date.now();
    const rotated = client({
      requestSigning: {
        alg: "ed25519",
        keys: [
          { keyId: "k1", jwk: SIGNING.jwk, notAfter: now + 86_400_000 },
          { keyId: "k2", jwk: SIGNING_2.jwk },
        ],
      },
    });
    const { router } = app(only(rotated), TOKENS);
    const withK2 = { keyId: "k2", key: SIGNING_2.pair.privateKey };
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    expect((await send(router, { headers: BEARER, sign: withK2 })).status).toBe(
      200,
    );
    setSystemTime(new Date(now + 86_400_000));
    expect((await problem(await send(router, { headers: BEARER }))).code).toBe(
      "signature-unknown-key",
    );
    expect((await send(router, { headers: BEARER, sign: withK2 })).status).toBe(
      200,
    );
  });

  it("refuses a key before its notBefore", async () => {
    const now = Date.now();
    const early = client({
      requestSigning: {
        alg: "ed25519",
        keys: [{ keyId: "k1", jwk: SIGNING.jwk, notBefore: now + 60_000 }],
      },
    });
    const { router } = app(only(early), TOKENS);
    expect((await problem(await send(router, { headers: BEARER }))).code).toBe(
      "signature-unknown-key",
    );
  });
});

describe("the public URL", () => {
  it("a partner signing the internal URL fails; the public one passes", async () => {
    const { router } = app(only(client()), TOKENS);
    const internal = await send(router, {
      headers: BEARER,
      signedOrigin: INTERNAL,
    });
    expect((await problem(internal)).code).toBe("signature-invalid");
    expect((await send(router, { headers: BEARER })).status).toBe(200);
  });

  it("X-Forwarded-Host and X-Forwarded-Proto from anyone do not change what is checked", async () => {
    const { router } = app(only(client()), TOKENS, { proxies: ["10.0.0.0/8"] });
    const response = await send(router, {
      headers: {
        ...BEARER,
        "x-forwarded-host": "evil.example",
        "x-forwarded-proto": "http",
      },
      signedOrigin: "http://evil.example",
      from: "10.0.0.1",
    });
    expect((await problem(response)).code).toBe("signature-invalid");
  });

  it("takes a function of the request for several host names", async () => {
    const { router } = app(only(client()), TOKENS, {
      publicOrigin: (req) =>
        req.getHeader("x-tenant") === "two"
          ? "https://two.example.test"
          : ORIGIN,
    });
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    const two = await send(router, {
      headers: { ...BEARER, "x-tenant": "two" },
      signedOrigin: "https://two.example.test",
    });
    expect(two.status).toBe(200);
  });
});

describe("the refusal styles", () => {
  it("debugSignatureBase adds the server's base to signature-invalid", async () => {
    const { router } = app(only(client()), TOKENS, {
      debugSignatureBase: true,
    });
    const body = await problem(
      await send(router, { headers: BEARER, signedOrigin: INTERNAL }),
    );
    expect(body.code).toBe("signature-invalid");
    expect(body.base).toContain(`"@target-uri": ${ORIGIN}/partner/orders`);
  });

  it("leaves the base out by default (the control)", async () => {
    const { router } = app(only(client()), TOKENS);
    const body = await problem(
      await send(router, { headers: BEARER, signedOrigin: INTERNAL }),
    );
    expect(body.base).toBeUndefined();
  });

  it("uniformErrors answers one text per status and keeps the code", async () => {
    const { router } = app(
      only(client({ ipAllowlist: ["198.51.100.0/24"] })),
      TOKENS,
      {
        uniformErrors: true,
        debugSignatureBase: true,
      },
    );
    const forbidden = await problem(await send(router, { headers: BEARER }));
    expect(forbidden).toMatchObject({
      code: "address-not-allowed",
      detail: "The request is not allowed.",
    });
    const unsigned = await problem(
      await send(router, {
        headers: BEARER,
        signedOrigin: INTERNAL,
        from: "198.51.100.4",
      }),
    );
    expect(unsigned).toMatchObject({
      code: "signature-invalid",
      detail: "The request could not be authenticated.",
    });
    expect(unsigned.base).toBeUndefined();
  });
});

describe("the clients callback", () => {
  it("applies a change on the next call: a removed key, then a revoked client", async () => {
    let current = client();
    const { router } = app(
      (id) => (id === current.id ? current : undefined),
      TOKENS,
    );
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    current = client({
      revision: 2,
      requestSigning: {
        alg: "ed25519",
        keys: [{ keyId: "k2", jwk: SIGNING_2.jwk }],
      },
    });
    expect((await problem(await send(router, { headers: BEARER }))).code).toBe(
      "signature-unknown-key",
    );
    current = { ...current, revision: 3, active: false };
    expect((await problem(await send(router, { headers: BEARER }))).code).toBe(
      "client-inactive",
    );
  });

  it("keeps a revision compiled: the same revision answered again is not read again", async () => {
    let reads = 0;
    const base = client();
    const counted = {
      ...base,
      get ipAllowlist() {
        reads++;
        return base.ipAllowlist;
      },
    } as PartnerClient;
    const { router } = app(() => counted, TOKENS);
    for (let i = 0; i < 3; i++)
      expect((await send(router, { headers: BEARER })).status).toBe(200);
    const once = reads;
    expect(once).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) await send(router, { headers: BEARER });
    expect(reads).toBe(once);
  });

  it("an incoherent client from the callback fails its call with a ConfigError naming it", async () => {
    const errors: unknown[] = [];
    const broken = client({
      tokenBinding: { mode: "certificate" },
    });
    const { router } = app(only(broken), TOKENS);
    router.use(((error: unknown, _req, res, _next) => {
      errors.push(error);
      res.status(500).send("error");
    }) satisfies RouterErrorMiddlewareHandler);
    const response = await send(router, { headers: BEARER });
    expect(response.status).toBe(500);
    expect(errors[0]).toBeInstanceOf(ConfigError);
    expect((errors[0] as Error).message).toContain('"acme-orders"');
    expect((errors[0] as Error).message).toContain("tls_client_auth");
  });
});

describe("options refused at setup", () => {
  const base: PartnerVerificationOptions = {
    clients: () => undefined,
    token: () => undefined,
    publicOrigin: ORIGIN,
    replay: memoryReplayStore(),
  };
  const refused = (
    options: Partial<PartnerVerificationOptions>,
    text: string,
  ) =>
    expect(() =>
      partnerVerification({
        ...base,
        ...options,
      }),
    ).toThrow(text);

  it("each with its reason", () => {
    refused({ clients: undefined }, "clients must be a function");
    refused({ token: "x" as never }, "token must be a function");
    refused({ replay: {} as never }, "replay must be a replay store");
    refused(
      { publicOrigin: "api.example.com" },
      "publicOrigin must be the origin",
    );
    refused(
      { publicOrigin: `${ORIGIN}/v1` },
      "publicOrigin must be the origin",
    );
    refused(
      { publicOrigin: "ftp://api.example.com" },
      "publicOrigin must be the origin",
    );
    refused(
      { proxies: Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`) },
      "at most 20",
    );
    refused({ proxies: ["not-an-address"] }, "proxies:");
    refused({ floor: "sometimes" as never }, "floor must be");
    refused({ uniformErrors: "yes" as never }, "uniformErrors must be");
  });

  it("accepts the same options with each fixed (the control)", () => {
    expect(() =>
      partnerVerification({
        ...base,
        proxies: ["10.0.0.0/8"],
        floor: "always",
      }),
    ).not.toThrow();
  });

  it("refuses debugSignatureBase when NODE_ENV is production", () => {
    const saved = Bun.env.NODE_ENV;
    try {
      Bun.env.NODE_ENV = "production";
      refused(
        { debugSignatureBase: true },
        "refused when NODE_ENV is production",
      );
      Bun.env.NODE_ENV = "development";
      expect(() =>
        partnerVerification({ ...base, debugSignatureBase: true }),
      ).not.toThrow();
    } finally {
      Bun.env.NODE_ENV = saved;
    }
  });
});

describe("a signed request delivered as received", () => {
  it("keeps the query's order: a partner that re-orders it fails", async () => {
    const { router } = app(only(client()), TOKENS);
    const request = await signed({
      path: "/partner/orders?b=2&a=1",
      headers: BEARER,
    });
    expect(
      (await deliver(router, request, { path: "/partner/orders?b=2&a=1" }))
        .status,
    ).toBe(200);
    const again = await signed({
      path: "/partner/orders?b=2&a=1",
      headers: BEARER,
    });
    expect(
      (
        await problem(
          await deliver(router, again, { path: "/partner/orders?a=1&b=2" }),
        )
      ).code,
    ).toBe("signature-invalid");
  });
});
