/**
 * The token endpoint: each method, the one-method rule, the order of its
 * checks, DPoP at issuance and RFC 6749's error bodies. Every refusal has a
 * passing call beside it that differs in the one thing refused.
 */
import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import {
  createClientAssertion,
  createDpopProof,
  jwkThumbprint,
} from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";
import {
  issueClientSecret,
  partnerVerification,
} from "../../lib/partners/index";
import type { PartnerClient } from "../../lib/partners/index";
import { JWT_BEARER } from "../../lib/partners/token";
import {
  app,
  client,
  DPOP_KEY,
  INTERNAL,
  PARTNER_IP,
  SIGNING,
  SIGNING_2,
  spyStore,
  THUMBPRINT_A,
  THUMBPRINT_B,
  TOKEN_ENDPOINT,
} from "./fixtures";
import { BunRouter } from "@bunnery/common";

afterEach(() => setSystemTime());

const ISSUED = issueClientSecret({ keyId: "s1" });
const OTHER = issueClientSecret({ keyId: "s2" });

/** A client_secret client whose secret is {@link ISSUED}. */
const secretClient = (overrides: Partial<PartnerClient> = {}): PartnerClient =>
  client({
    clientAuth: { method: "client_secret", secrets: [ISSUED.credential] },
    ...overrides,
  });

/** A private_key_jwt client whose assertion key is SIGNING_2, as `a1`. */
const jwtClient = (overrides: Partial<PartnerClient> = {}): PartnerClient =>
  client({
    clientAuth: {
      method: "private_key_jwt",
      keys: [{ keyId: "a1", jwk: SIGNING_2.jwk }],
    },
    ...overrides,
  });

/** A tls_client_auth client registered with THUMBPRINT_A. */
const tlsClient = (overrides: Partial<PartnerClient> = {}): PartnerClient =>
  client({
    clientAuth: {
      method: "tls_client_auth",
      thumbprints: [{ keyId: "c1", thumbprint: THUMBPRINT_A }],
    },
    ...overrides,
  });

const only =
  (...list: PartnerClient[]) =>
  (id: string): PartnerClient | undefined =>
    list.find((entry) => entry.id === id);

/** POSTs a token request. */
function request(
  router: BunRouter,
  form: Record<string, string>,
  options: {
    headers?: Record<string, string>;
    from?: string;
  } = {},
): Promise<Response> {
  return router.fetch(
    new Request(`${INTERNAL}/oauth/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...options.headers,
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        ...form,
      }).toString(),
    }),
    { remoteAddress: options.from ?? PARTNER_IP },
  );
}

/** `Authorization: Basic` for an id and a secret, form-encoded first. */
const basic = (id: string, secret: string): string =>
  `Basic ${btoa(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`)}`;

/** A client assertion for `acme-orders`, signed with SIGNING_2 as `a1`. */
function assertion(
  overrides: Partial<Parameters<typeof createClientAssertion>[0]> = {},
): Promise<string> {
  return createClientAssertion({
    key: SIGNING_2.pair.privateKey,
    keyId: "a1",
    clientId: "acme-orders",
    audience: TOKEN_ENDPOINT,
    ...overrides,
  });
}

/** The JSON body of an answer. */
async function body(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

describe("client_secret", () => {
  it("issues a token for the right secret, in the form or in Basic", async () => {
    const { router } = app(only(secretClient()), {});
    const viaForm = await request(router, {
      client_id: "acme-orders",
      client_secret: ISSUED.secret,
    });
    expect(viaForm.status).toBe(200);
    expect(viaForm.headers.get("cache-control")).toBe("no-store");
    expect(viaForm.headers.get("pragma")).toBe("no-cache");
    const issued = await body(viaForm);
    expect(issued).toEqual({
      access_token: "token-for-acme-orders",
      token_type: "Bearer",
      expires_in: 600,
      key_id: "s1",
      method: "client_secret",
    });
    // An unbound token's `cnf: undefined` is left out of the answer.
    expect(Object.keys(issued)).not.toContain("cnf");
    const viaBasic = await request(
      router,
      {},
      { headers: { authorization: basic("acme-orders", ISSUED.secret) } },
    );
    expect(viaBasic.status).toBe(200);
  });

  it("refuses a secret past its notAfter, before its notBefore, or taken off the client", async () => {
    const now = Date.now();
    const cases: [string, PartnerClient, number][] = [
      [
        "in its window",
        secretClient({
          clientAuth: {
            method: "client_secret",
            secrets: [
              {
                ...ISSUED.credential,
                notBefore: now - 1_000,
                notAfter: now + 60_000,
              },
            ],
          },
        }),
        200,
      ],
      [
        "expired",
        secretClient({
          clientAuth: {
            method: "client_secret",
            secrets: [{ ...ISSUED.credential, notAfter: now - 1_000 }],
          },
        }),
        401,
      ],
      [
        "not yet valid",
        secretClient({
          clientAuth: {
            method: "client_secret",
            secrets: [{ ...ISSUED.credential, notBefore: now + 60_000 }],
          },
        }),
        401,
      ],
      [
        "revoked",
        secretClient({
          clientAuth: { method: "client_secret", secrets: [OTHER.credential] },
        }),
        401,
      ],
    ];
    for (const [what, entry, status] of cases) {
      const { router } = app(only(entry), {});
      const response = await request(router, {
        client_id: "acme-orders",
        client_secret: ISSUED.secret,
      });
      expect(response.status, what).toBe(status);
      const answer = await body(response);
      if (status === 401) {
        expect(answer.error, what).toBe("invalid_client");
        expect(Object.keys(answer), what).not.toContain("access_token");
      } else {
        expect(answer.access_token, what).toBe("token-for-acme-orders");
      }
    }
  });

  it("refuses a wrong secret, with WWW-Authenticate: Basic when Basic was used", async () => {
    const { router } = app(only(secretClient()), {});
    const viaForm = await request(router, {
      client_id: "acme-orders",
      client_secret: OTHER.secret,
    });
    expect(viaForm.status).toBe(401);
    expect(viaForm.headers.get("www-authenticate")).toBeNull();
    expect(await body(viaForm)).toEqual({
      error: "invalid_client",
      error_description: "The client secret is missing or not valid.",
    });
    const viaBasic = await request(
      router,
      {},
      { headers: { authorization: basic("acme-orders", OTHER.secret) } },
    );
    expect(viaBasic.status).toBe(401);
    expect(viaBasic.headers.get("www-authenticate")).toBe("Basic");
  });

  it("accepts either secret while both are live, and the old one no longer after its notAfter", async () => {
    const now = Date.now();
    const rotated = secretClient({
      clientAuth: {
        method: "client_secret",
        secrets: [
          { ...ISSUED.credential, notAfter: now + 60_000 },
          OTHER.credential,
        ],
      },
    });
    const { router } = app(only(rotated), {});
    for (const secret of [ISSUED.secret, OTHER.secret])
      expect(
        (
          await request(router, {
            client_id: "acme-orders",
            client_secret: secret,
          })
        ).status,
      ).toBe(200);
    const answer = await body(
      await request(router, {
        client_id: "acme-orders",
        client_secret: OTHER.secret,
      }),
    );
    expect(answer.key_id).toBe("s2");
    setSystemTime(new Date(now + 60_000));
    expect(
      (
        await request(router, {
          client_id: "acme-orders",
          client_secret: ISSUED.secret,
        })
      ).status,
    ).toBe(401);
  });
});

describe("1. exactly one method", () => {
  it("refuses two methods at once, even when both are valid", async () => {
    const { router } = app(only(secretClient()), {});
    const response = await request(
      router,
      { client_id: "acme-orders", client_secret: ISSUED.secret },
      { headers: { authorization: basic("acme-orders", ISSUED.secret) } },
    );
    expect(response.status).toBe(401);
    expect(await body(response)).toEqual({
      error: "invalid_client",
      error_description: "Exactly one client authentication method is allowed.",
    });
    const withAssertion = await request(router, {
      client_id: "acme-orders",
      client_secret: ISSUED.secret,
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion(),
    });
    expect(withAssertion.status).toBe(401);
  });

  it("refuses none, a repeated parameter, and a client_id that differs from Basic's", async () => {
    const { router } = app(only(secretClient()), {});
    const none = await request(router, { client_id: "acme-orders" });
    expect((await body(none)).error_description).toBe(
      "Exactly one client authentication method is allowed: no client authentication was presented.",
    );
    const repeated = await router.fetch(
      new Request(`${INTERNAL}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `client_id=acme-orders&client_secret=${ISSUED.secret}&client_secret=${ISSUED.secret}`,
      }),
      { remoteAddress: PARTNER_IP },
    );
    expect(repeated.status).toBe(401);
    const differs = await request(
      router,
      { client_id: "someone-else" },
      { headers: { authorization: basic("acme-orders", ISSUED.secret) } },
    );
    expect((await body(differs)).error_description).toBe(
      "Exactly one client authentication method is allowed: client_id differs from the Basic credentials.",
    );
  });
});

describe("2–5. the client, the floor, the address and the method", () => {
  it("refuses an unknown or switched-off client as unknown", async () => {
    const { router } = app(only(secretClient({ active: false })), {});
    for (const id of ["acme-orders", "nobody"]) {
      const response = await request(router, {
        client_id: id,
        client_secret: ISSUED.secret,
      });
      expect(response.status).toBe(401);
      expect((await body(response)).error_description).toBe("Unknown client.");
    }
  });

  it("refuses a client below the floor, and logs it once", async () => {
    const bare = secretClient({ requestSigning: { alg: "off" } });
    const { router, events } = app(only(bare), {}, { floor: "always" });
    for (let i = 0; i < 2; i++) {
      const response = await request(router, {
        client_id: "acme-orders",
        client_secret: ISSUED.secret,
      });
      expect((await body(response)).error_description).toBe(
        "Client authentication failed.",
      );
    }
    expect(events.filter((event) => event.level === "error")).toHaveLength(1);
    // The control: the same client signing its calls is above it.
    const { router: signing } = app(
      only(secretClient()),
      {},
      { floor: "always" },
    );
    expect(
      (
        await request(signing, {
          client_id: "acme-orders",
          client_secret: ISSUED.secret,
        })
      ).status,
    ).toBe(200);
  });

  it("refuses an address off the allowlist, before the secret is looked at", async () => {
    const { router } = app(
      only(secretClient({ ipAllowlist: ["198.51.100.0/24"] })),
      {},
    );
    const response = await request(router, {
      client_id: "acme-orders",
      client_secret: OTHER.secret,
    });
    expect((await body(response)).error_description).toBe(
      "This client may not call from this address.",
    );
    expect(
      (
        await request(
          router,
          { client_id: "acme-orders", client_secret: ISSUED.secret },
          { from: "198.51.100.20" },
        )
      ).status,
    ).toBe(200);
  });

  it("refuses another method than the policy's, even a valid one, and names the right one", async () => {
    const both = secretClient();
    const { router } = app(only(both), {});
    const response = await request(router, {
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion(),
    });
    expect(response.status).toBe(401);
    expect((await body(response)).error_description).toBe(
      "This client must authenticate with a client secret.",
    );
  });
});

describe("private_key_jwt", () => {
  it("issues a token for a good assertion, with or without client_id", async () => {
    const { router } = app(only(jwtClient()), {});
    const withId = await request(router, {
      client_id: "acme-orders",
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion(),
    });
    expect(withId.status).toBe(200);
    expect((await body(withId)).key_id).toBe("a1");
    const withoutId = await request(router, {
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion(),
    });
    expect(withoutId.status).toBe(200);
  });

  it("refuses a replayed assertion, the wrong audience, type or key", async () => {
    const { router } = app(only(jwtClient()), {});
    const once = await assertion();
    const form = {
      client_id: "acme-orders",
      client_assertion_type: JWT_BEARER,
      client_assertion: once,
    };
    expect((await request(router, form)).status).toBe(200);
    const again = await request(router, form);
    expect(await body(again)).toEqual({
      error: "invalid_client",
      error_description: "The client assertion's jti was already used.",
    });
    const audience = await request(router, {
      ...form,
      client_assertion: await assertion({
        audience: `${INTERNAL}/oauth/token`,
      }),
    });
    expect((await body(audience)).error_description).toStartWith(
      "The client assertion is not valid: ",
    );
    const type = await request(router, {
      ...form,
      client_assertion_type: "urn:example:other",
      client_assertion: await assertion(),
    });
    expect((await body(type)).error_description).toBe(
      "The client assertion is not valid: client_assertion_type is not the JWT bearer type.",
    );
    const key = await request(router, {
      ...form,
      client_assertion: await assertion({ key: SIGNING.pair.privateKey }),
    });
    expect(key.status).toBe(401);
  });

  it("claims nothing for an assertion that fails, and the jti last", async () => {
    const store = spyStore();
    const { router } = app(only(jwtClient()), {}, { replay: store });
    await request(router, {
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion({ key: SIGNING.pair.privateKey }),
    });
    expect(store.claims).toEqual([]);
    await request(router, {
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion(),
    });
    expect(store.claims).toHaveLength(1);
    expect(store.claims[0]).toStartWith("jwt:acme-orders:");
  });

  it("claims no jti when the DPoP proof after it fails", async () => {
    const store = spyStore();
    const { router } = app(
      only(jwtClient({ tokenBinding: { mode: "dpop" } })),
      {},
      { replay: store },
    );
    const response = await request(
      router,
      {
        client_assertion_type: JWT_BEARER,
        client_assertion: await assertion(),
      },
      { headers: { dpop: "not-a-proof" } },
    );
    expect(response.status).toBe(400);
    expect(store.claims).toEqual([]);
  });
});

describe("tls_client_auth", () => {
  it("issues a token for the registered certificate, bound to it with certificate binding", async () => {
    const { router } = app(
      only(tlsClient({ tokenBinding: { mode: "certificate" } })),
      {},
    );
    const response = await request(
      router,
      { client_id: "acme-orders" },
      { headers: { "x-test-certificate": THUMBPRINT_A } },
    );
    expect(response.status).toBe(200);
    expect(await body(response)).toMatchObject({
      token_type: "Bearer",
      cnf: { "x5t#S256": THUMBPRINT_A },
      key_id: "c1",
    });
  });

  it("refuses another certificate, none, and one the source could not name", async () => {
    const { router } = app(only(tlsClient()), {});
    const other = await request(
      router,
      { client_id: "acme-orders" },
      { headers: { "x-test-certificate": THUMBPRINT_B } },
    );
    expect(await body(other)).toEqual({
      error: "invalid_client",
      error_description: "The client certificate is missing or not registered.",
    });
    const none = await request(router, { client_id: "acme-orders" });
    expect(none.status).toBe(401);
    const unnamed = await request(
      router,
      { client_id: "acme-orders" },
      { headers: { "x-test-certificate": "listener" } },
    );
    expect(unnamed.status).toBe(401);
  });
});

describe("6. DPoP at issuance", () => {
  const dpopClient = secretClient({ tokenBinding: { mode: "dpop" } });
  const form = { client_id: "acme-orders", client_secret: ISSUED.secret };
  const issuanceProof = (
    options: { url?: string; accessToken?: string } = {},
  ) =>
    createDpopProof({
      key: DPOP_KEY,
      method: "POST",
      url: options.url ?? TOKEN_ENDPOINT,
      accessToken: options.accessToken,
    });

  it("binds the token to the proof's key, as token_type DPoP", async () => {
    const { router } = app(only(dpopClient), {});
    const response = await request(router, form, {
      headers: { dpop: await issuanceProof() },
    });
    expect(response.status).toBe(200);
    const jkt = await jwkThumbprint(
      await crypto.subtle.exportKey("jwk", DPOP_KEY.publicKey),
    );
    expect(await body(response)).toMatchObject({
      token_type: "DPoP",
      cnf: { jkt },
    });
  });

  it("refuses no proof, a proof for another URL, one with ath, and one used twice, with 400", async () => {
    const { router } = app(only(dpopClient), {});
    const missing = await request(router, form);
    expect(missing.status).toBe(400);
    expect(await body(missing)).toEqual({
      error: "invalid_dpop_proof",
      error_description:
        "The DPoP proof is not valid: the DPoP header is missing.",
    });
    const elsewhere = await request(router, form, {
      headers: {
        dpop: await issuanceProof({ url: `${INTERNAL}/oauth/token` }),
      },
    });
    expect(elsewhere.status).toBe(400);
    const withAth = await request(router, form, {
      headers: { dpop: await issuanceProof({ accessToken: "x" }) },
    });
    expect((await body(withAth)).error_description).toBe(
      "The DPoP proof is not valid: a proof at the token endpoint has no ath.",
    );
    const once = await issuanceProof();
    expect(
      (await request(router, form, { headers: { dpop: once } })).status,
    ).toBe(200);
    const twice = await request(router, form, { headers: { dpop: once } });
    expect(await body(twice)).toEqual({
      error: "invalid_dpop_proof",
      error_description: "The DPoP proof's jti was already used.",
    });
  });

  it("checks the client before the proof: a wrong secret with a bad proof is invalid_client", async () => {
    const { router } = app(only(dpopClient), {});
    const response = await request(
      router,
      { client_id: "acme-orders", client_secret: OTHER.secret },
      { headers: { dpop: "not-a-proof" } },
    );
    expect(response.status).toBe(401);
    expect((await body(response)).error).toBe("invalid_client");
  });
});

describe("the replay store failing", () => {
  it("answers 503 temporarily_unavailable with Retry-After, never a token", async () => {
    const broken = {
      claim: () => Promise.reject(new Error("store down")),
    };
    const { router, events } = app(only(jwtClient()), {}, { replay: broken });
    const response = await request(router, {
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion(),
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect((await body(response)).error).toBe("temporarily_unavailable");
    expect(events.filter((event) => event.level === "error")).toHaveLength(1);
  });
});

describe("uniformErrors", () => {
  it("drops the reason from each description, and the method's name", async () => {
    const { router } = app(only(secretClient()), {}, { uniformErrors: true });
    const none = await request(router, { client_id: "acme-orders" });
    expect((await body(none)).error_description).toBe(
      "Exactly one client authentication method is allowed.",
    );
    const method = await request(router, {
      client_assertion_type: JWT_BEARER,
      client_assertion: await assertion(),
    });
    expect((await body(method)).error_description).toBe(
      "This client must authenticate with another method.",
    );
  });
});

describe("authenticateClient and tokenEndpoint without the option", () => {
  it("refuse at setup and on the call, naming the option", async () => {
    const partners = partnerVerification({
      clients: () => undefined,
      token: () => undefined,
      publicOrigin: "https://api.example.com",
      replay: memoryReplayStore(),
    });
    expect(() => partners.tokenEndpoint(() => ({}))).toThrow(
      "tokenEndpoint() needs the tokenEndpoint option",
    );
    const router = new BunRouter();
    router.post("/oauth/token", async (req, res) => {
      try {
        await partners.authenticateClient(req);
        res.send("authenticated");
      } catch (error) {
        res.send((error as Error).message);
      }
    });
    const answer = await request(router, {
      client_id: "acme-orders",
      client_secret: ISSUED.secret,
    });
    expect(await answer.text()).toContain(
      "authenticateClient() needs the tokenEndpoint option",
    );
  });

  it("refuses a token endpoint that is not a URL", () => {
    expect(() =>
      partnerVerification({
        clients: () => undefined,
        token: () => undefined,
        publicOrigin: "https://api.example.com",
        replay: memoryReplayStore(),
        tokenEndpoint: "/oauth/token",
      }),
    ).toThrow("tokenEndpoint must be the token endpoint's URL");
  });
});

describe("issueClientSecret", () => {
  it("answers 32 random bytes once, and stores only their hash", () => {
    const a = issueClientSecret();
    const b = issueClientSecret();
    expect(a.secret).toMatch(/^[\w-]{43}$/);
    expect(a.secret).not.toBe(b.secret);
    expect(a.credential.keyId).toMatch(/^cs_[\w-]{12}$/);
    expect(a.credential.keyId).not.toBe(b.credential.keyId);
    expect(a.credential.sha256).toBe(
      new Bun.CryptoHasher("sha256").update(a.secret).digest("hex"),
    );
    expect(JSON.stringify(a.credential)).not.toContain(a.secret);
  });

  it("takes a key id and a window, and refuses a bad key id", () => {
    expect(
      issueClientSecret({ keyId: "s9", notBefore: 1, notAfter: 2 }).credential,
    ).toMatchObject({ keyId: "s9", notBefore: 1, notAfter: 2 });
    expect(() => issueClientSecret({ keyId: "no spaces" })).toThrow(
      "keyId must be 1 to 64",
    );
  });
});
