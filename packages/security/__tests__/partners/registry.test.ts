/**
 * The store-backed registry: clients and settings round-trip through a
 * security store; a write in another process reaches the next call through
 * the change feed; a key id names one kind of credential across revisions;
 * HMAC secrets are sealed at rest; a secret that no longer opens is a
 * credential that is never live, logged once, never shown; rotations
 * overlap.
 */
import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { createTestLogger } from "@bunnery/common";
import type { LogEvent } from "@bunnery/common";
import {
  issueClientSecret,
  partnerRegistry,
  rotateCredentials,
} from "../../lib/partners/index";
import type {
  PartnerClient,
  PartnerRegistry,
  PartnerRegistryOptions,
} from "../../lib/partners/index";
import { sealedFields } from "../../lib/sealing/index";
import { memoryStore, sqliteStore } from "../../lib/store/index";
import type { SecurityStoreDriver, StoreCodec } from "../../lib/store/index";
import {
  app,
  client,
  HMAC_SECRET,
  INTERNAL,
  PARTNER_IP,
  problem,
  send,
  SIGNING_2,
  verified,
} from "./fixtures";

const KEY_A = { id: "seal-a", key: new Uint8Array(32).fill(3) };
const KEY_B = { id: "seal-b", key: new Uint8Array(32).fill(4) };
const CHANGE = {
  ifRevision: null,
  by: "ops@example.com",
  reason: "onboarding",
};
const TOKENS = { "tok-1": { clientId: "acme-orders" } };
const BEARER = { authorization: "Bearer tok-1" };
const SECRET_TEXT = HMAC_SECRET.toBase64({
  alphabet: "base64url",
  omitPadding: true,
});
const DAY = 86_400_000;

/** A codec that stores bodies as given: writes raw documents for the tests. */
const RAW: StoreCodec = { seal: (body) => body, open: (body) => body };

const closing: { close: () => unknown }[] = [];
const dirs: string[] = [];
afterEach(async () => {
  setSystemTime();
  for (const item of closing.splice(0).reverse()) await item.close();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

/** A registry over `store`, polling every 10 ms, closed after the test. */
function registryOver(
  store: SecurityStoreDriver,
  options: Partial<PartnerRegistryOptions> = {},
): PartnerRegistry {
  const registry = partnerRegistry({ store, pollIntervalMs: 10, ...options });
  closing.push(registry);
  return registry;
}

/** A store, closed after the test. */
function kept(store: SecurityStoreDriver): SecurityStoreDriver {
  closing.push(store);
  return store;
}

/** A temporary SQLite path. */
function sqlitePath(): string {
  const dir = mkdtempSync(join(tmpdir(), "partners-registry-"));
  dirs.push(dir);
  return join(dir, "security.sqlite");
}

/** A client signing with HMAC secrets. */
const hmacClient = (
  secrets: {
    keyId: string;
    secret: Uint8Array;
    notBefore?: number;
    notAfter?: number;
  }[],
  overrides: Partial<PartnerClient> = {},
): PartnerClient =>
  client({ requestSigning: { alg: "hmac-sha256", secrets }, ...overrides });

/** The HMAC signing secrets of `found`; fails when it does not sign with HMAC. */
function hmacSecrets(
  found: PartnerClient | undefined,
): { keyId: string; secret: Uint8Array; notAfter?: number }[] {
  const signing = found?.requestSigning;
  if (signing?.alg !== "hmac-sha256") throw new Error("not an HMAC client");
  return [...signing.secrets];
}

/** Waits until `check` holds, or fails after two seconds. */
async function eventually(check: () => Promise<boolean>): Promise<void> {
  const until = Date.now() + 2_000;
  while (!(await check())) {
    if (Date.now() > until) throw new Error("not within two seconds");
    await Bun.sleep(5);
  }
}

/** Sends an HMAC-signed call with `secret` as `keyId`. */
const hmacCall = (
  router: Parameters<typeof send>[0],
  secret: Uint8Array,
  keyId: string,
): Promise<Response> =>
  send(router, {
    headers: BEARER,
    sign: { alg: "hmac-sha256", key: secret, keyId },
  });

describe("partnerRegistry: clients", () => {
  it("round-trips a client: the store's revision, its HMAC secrets as bytes, base64url text at rest", async () => {
    const store = kept(memoryStore());
    const registry = registryOver(store);
    const written = await registry.put(
      hmacClient([{ keyId: "h1", secret: HMAC_SECRET }], { revision: 99 }),
      CHANGE,
    );
    expect(written).toEqual({ ok: true, revision: 1 });
    const read = await registry.clients("acme-orders");
    expect(read?.revision).toBe(1);
    expect(read?.requestSigning).toEqual({
      alg: "hmac-sha256",
      secrets: [
        { keyId: "h1", secret: HMAC_SECRET, registeredAt: expect.any(Number) },
      ],
    });
    expect(read).not.toHaveProperty("changedBy");
    expect(read).not.toHaveProperty("keyIds");
    const raw = (await store.get("partnerClient", "acme-orders"))?.doc;
    expect(raw).toMatchObject({
      requestSigning: { secrets: [{ keyId: "h1", secret: SECRET_TEXT }] },
      changedBy: "ops@example.com",
      changeReason: "onboarding",
      keyIds: { s1: "a client secret", h1: "an HMAC signing secret" },
    });
    expect(raw).not.toHaveProperty("revision");
    expect(await registry.clients("nobody")).toBeUndefined();
  });

  it("records when each credential was first stored, of every kind, and keeps it on every later save", async () => {
    const store = kept(memoryStore());
    const registry = registryOver(store);
    const first = new Date("2026-12-01T10:00:00Z").getTime();
    setSystemTime(first);
    await registry.put(
      client({
        clientAuth: {
          method: "private_key_jwt",
          keys: [{ keyId: "a1", jwk: SIGNING_2.jwk }],
        },
        requestSigning: {
          alg: "hmac-sha256",
          secrets: [{ keyId: "h1", secret: HMAC_SECRET }],
        },
      }),
      CHANGE,
    );
    let read = await registry.clients("acme-orders");
    expect(read?.clientAuth).toMatchObject({ keys: [{ registeredAt: first }] });
    expect(hmacSecrets(read)[0]).toMatchObject({ registeredAt: first });
    // A later save, with a value given for the stored one and a new key:
    // the stored value stands, and only the new one is stamped.
    const later = first + 3 * DAY;
    setSystemTime(later);
    await registry.put(
      client({
        clientAuth: {
          method: "private_key_jwt",
          keys: [
            {
              keyId: "a1",
              jwk: SIGNING_2.jwk,
              notAfter: later + DAY,
              registeredAt: 5,
            },
            { keyId: "a2", jwk: SIGNING_2.jwk },
          ],
        },
        requestSigning: {
          alg: "hmac-sha256",
          secrets: [{ keyId: "h1", secret: HMAC_SECRET }],
        },
      }),
      { ...CHANGE, ifRevision: 1 },
    );
    read = await registry.clients("acme-orders");
    expect(read?.clientAuth).toMatchObject({
      keys: [
        { keyId: "a1", registeredAt: first },
        { keyId: "a2", registeredAt: later },
      ],
    });
    expect(hmacSecrets(read)[0]).toMatchObject({ registeredAt: first });
    // The same for a client certificate and an Ed25519 signing key.
    await registry.put(
      client({
        id: "acme-certs",
        clientAuth: {
          method: "tls_client_auth",
          thumbprints: [{ keyId: "t1", thumbprint: "A".repeat(43) }],
        },
      }),
      CHANGE,
    );
    const certs = await registry.clients("acme-certs");
    expect(certs?.clientAuth).toMatchObject({
      thumbprints: [{ registeredAt: later }],
    });
    expect(certs?.requestSigning).toMatchObject({
      keys: [{ keyId: "k1", registeredAt: later }],
    });
  });

  it("leaves a credential stored before registeredAt was recorded without one, saved again", async () => {
    const store = kept(memoryStore());
    const registry = registryOver(store);
    const { revision: _revision, ...old } = client({
      requestSigning: {
        alg: "ed25519",
        keys: [{ keyId: "k1", jwk: SIGNING_2.jwk }],
      },
    });
    await store.put(
      "partnerClient",
      "acme-orders",
      {
        ...old,
        changedBy: "ops@example.com",
        changeReason: "before",
        keyIds: { s1: "a client secret", k1: "an Ed25519 signing key" },
      },
      null,
    );
    await registry.put(
      client({
        requestSigning: {
          alg: "ed25519",
          keys: [{ keyId: "k1", jwk: SIGNING_2.jwk, registeredAt: 5 }],
        },
      }),
      { ...CHANGE, ifRevision: 1 },
    );
    const read = await registry.clients("acme-orders");
    expect(read?.requestSigning).not.toHaveProperty("keys.0.registeredAt");
    expect(read?.clientAuth).not.toHaveProperty("secrets.0.registeredAt");
  });

  it("refuses a stale revision, a client that breaks a rule, and a change without who or why", async () => {
    const registry = registryOver(kept(memoryStore()));
    expect(await registry.put(client(), CHANGE)).toEqual({
      ok: true,
      revision: 1,
    });
    expect(await registry.put(client({ active: false }), CHANGE)).toEqual({
      ok: false,
      revision: 1,
    });
    expect(
      await registry.put(client({ id: "fresh" }), { ...CHANGE, ifRevision: 4 }),
    ).toEqual({ ok: false, revision: undefined });
    expect(
      await registry.put(client({ active: false }), {
        ...CHANGE,
        ifRevision: 1,
      }),
    ).toEqual({ ok: true, revision: 2 });
    await expect(
      registry.put(client({ ipAllowlist: ["0.0.0.0/0"] }), {
        ...CHANGE,
        ifRevision: 2,
      }),
    ).rejects.toThrow('partner client "acme-orders" refused');
    await expect(
      registry.put(client(), { ...CHANGE, ifRevision: 2, by: " " }),
    ).rejects.toThrow("by must say who made the change");
    await expect(
      registry.put(client(), { ...CHANGE, ifRevision: 2, reason: "" }),
    ).rejects.toThrow("reason must say why");
    await expect(
      registry.put(client(), { ...CHANGE, ifRevision: 0 }),
    ).rejects.toThrow("ifRevision must be the stored revision");
  });

  it("refuses a key id that ever named another kind of credential of the client, revisions later", async () => {
    const registry = registryOver(kept(memoryStore()));
    await registry.put(client(), CHANGE); // k1: an Ed25519 signing key
    // Revision 2 drops k1 for k2.
    await registry.put(
      client({
        requestSigning: {
          alg: "ed25519",
          keys: [{ keyId: "k2", jwk: SIGNING_2.jwk }],
        },
      }),
      { ...CHANGE, ifRevision: 1 },
    );
    const reused = hmacClient([{ keyId: "k1", secret: HMAC_SECRET }]);
    await expect(
      registry.put(reused, { ...CHANGE, ifRevision: 2 }),
    ).rejects.toThrow(
      'key id "k1" was the id of an Ed25519 signing key of this client, and a key id names one kind of credential for good: give an HMAC signing secret a new key id',
    );
    // The control: a new key id is taken, and the same kind may come back.
    expect(
      (
        await registry.put(hmacClient([{ keyId: "h2", secret: HMAC_SECRET }]), {
          ...CHANGE,
          ifRevision: 2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (await registry.put(client(), { ...CHANGE, ifRevision: 3 })).ok,
    ).toBe(true);
  });

  it("reads a client once, and again only after the feed names it", async () => {
    const store = kept(memoryStore());
    let gets = 0;
    const counting: SecurityStoreDriver = {
      ...store,
      get: (...args) => {
        gets += 1;
        return store.get(...args);
      },
    };
    const registry = registryOver(counting);
    await registry.put(client(), CHANGE);
    await eventually(async () => {
      await registry.clients("acme-orders");
      return true;
    });
    gets = 0;
    for (let i = 0; i < 5; i++) await registry.clients("acme-orders");
    for (let i = 0; i < 5; i++) await registry.clients("nobody");
    expect(gets).toBe(1);
    // Another writer: the feed names the client, and it is read again.
    await store.put(
      "partnerClient",
      "nobody",
      (await store.get("partnerClient", "acme-orders"))!.doc,
      null,
    );
    await eventually(
      async () => (await registry.clients("nobody")) !== undefined,
    );
  });

  it("reads the store on every call while the feed fails, logging it once", async () => {
    const store = kept(memoryStore());
    let failing = false;
    let gets = 0;
    const flaky: SecurityStoreDriver = {
      ...store,
      get: (...args) => {
        gets += 1;
        return store.get(...args);
      },
      changesSince: (seq, limit) =>
        failing
          ? Promise.reject(new Error("feed down"))
          : store.changesSince(seq, limit),
    };
    const { logger, events } = createTestLogger();
    const registry = registryOver(flaky, { logger });
    await registry.put(client(), CHANGE);
    await registry.clients("acme-orders");
    gets = 0;
    await registry.clients("acme-orders");
    expect(gets).toBe(0);
    failing = true;
    await store.put("service", "nudge", {}, null);
    await Bun.sleep(40);
    gets = 0;
    for (let i = 0; i < 3; i++)
      expect((await registry.clients("acme-orders"))?.active).toBe(true);
    expect(gets).toBe(3);
    const failures = events.filter((event) =>
      event.message.includes("change feed failed"),
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]?.level).toBe("error");
    // The feed answers again: kept once more.
    failing = false;
    await eventually(async () => {
      gets = 0;
      await registry.clients("acme-orders");
      await registry.clients("acme-orders");
      return gets <= 1;
    });
  });

  it("applies a revoke written by a second process on the next call", async () => {
    const path = sqlitePath();
    const store = kept(sqliteStore({ path }));
    const registry = registryOver(store);
    expect((await registry.put(client(), CHANGE)).ok).toBe(true);
    const { router } = app(registry.clients, TOKENS);
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    const child = Bun.spawn({
      cmd: [
        process.execPath,
        new URL("./fixtures/revoke.ts", import.meta.url).pathname,
        path,
        "acme-orders",
        "1",
      ],
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await child.exited).toBe(0);
    await eventually(async () => {
      const response = await send(router, { headers: BEARER });
      return (
        response.status === 401 &&
        (await problem(response)).code === "client-inactive"
      );
    });
  });

  it("gives no token to a client a second process switched off, once the feed's poll has run", async () => {
    const path = sqlitePath();
    const store = kept(sqliteStore({ path }));
    // The default poll, 250 ms on SQLite, as a gateway runs it.
    const registry = partnerRegistry({ store });
    closing.push(registry);
    const issued = issueClientSecret({ keyId: "s1" });
    const secretClient = client({
      clientAuth: { method: "client_secret", secrets: [issued.credential] },
    });
    expect((await registry.put(secretClient, CHANGE)).ok).toBe(true);
    const { router } = app(registry.clients, TOKENS);
    const ask = (): Promise<Response> =>
      router.fetch(
        new Request(`${INTERNAL}/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            client_id: "acme-orders",
            client_secret: issued.secret,
          }).toString(),
        }),
        { remoteAddress: PARTNER_IP },
      );
    // Read once, so the registry holds the active client.
    expect((await ask()).status).toBe(200);
    const child = Bun.spawn({
      cmd: [
        process.execPath,
        new URL("./fixtures/revoke.ts", import.meta.url).pathname,
        path,
        "acme-orders",
        "1",
      ],
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await child.exited).toBe(0);
    const written = Date.now();
    // A poll later at most (with slack for a loaded machine), every call is refused.
    await eventually(async () => (await ask()).status === 401);
    expect(Date.now() - written).toBeLessThan(1_500);
    for (let i = 0; i < 3; i++) {
      const refused = await ask();
      expect(refused.status).toBe(401);
      const answer = await refused.json();
      expect(answer).toMatchObject({ error: "invalid_client" });
      expect(answer).not.toHaveProperty("access_token");
    }
  });

  it("deletes a client by its revision", async () => {
    const registry = registryOver(kept(memoryStore()));
    await registry.put(client(), CHANGE);
    expect(await registry.clients("acme-orders")).toBeDefined();
    expect(await registry.remove("acme-orders", 2)).toBe(false);
    expect(await registry.remove("acme-orders", 1)).toBe(true);
    expect(await registry.clients("acme-orders")).toBeUndefined();
  });

  it("authenticates an issued client secret it stores: the hash of the same text", async () => {
    const registry = registryOver(kept(memoryStore()));
    const issued = issueClientSecret({ keyId: "s9" });
    await registry.put(
      client({
        clientAuth: { method: "client_secret", secrets: [issued.credential] },
      }),
      CHANGE,
    );
    const { router } = app(registry.clients, {});
    const token = (secret: string) =>
      router.fetch(
        new Request(`${INTERNAL}/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            client_id: "acme-orders",
            client_secret: secret,
          }).toString(),
        }),
        { remoteAddress: PARTNER_IP },
      );
    const ok = await token(issued.secret);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ key_id: "s9" });
    // The control: another secret is refused.
    expect((await token(issueClientSecret().secret)).status).toBe(401);
  });

  it("refuses options it cannot use, and calls once closed", async () => {
    expect(() => partnerRegistry({ store: {} as SecurityStoreDriver })).toThrow(
      "store must be a security store",
    );
    expect(() =>
      partnerRegistry({ store: memoryStore(), pollIntervalMs: 1 }),
    ).toThrow("pollIntervalMs must be a whole number");
    const registry = partnerRegistry({ store: kept(memoryStore()) });
    registry.close();
    registry.close();
    await expect(registry.clients("acme-orders")).rejects.toThrow(
      "the registry is closed",
    );
  });
});

describe("partnerRegistry: settings", () => {
  it("stores the settings, which partnerVerification takes as they are", async () => {
    const store = kept(memoryStore());
    const registry = registryOver(store);
    expect(await registry.settings()).toBeUndefined();
    const settings = {
      publicOrigin: "https://api.example.test",
      tokenEndpoint: "https://api.example.test/oauth/token",
      proxies: ["10.0.0.0/8"],
      floor: "off" as const,
    };
    expect(await registry.putSettings(settings, CHANGE)).toEqual({
      ok: true,
      revision: 1,
    });
    expect(await registry.settings()).toEqual(settings);
    expect((await store.get("partnerSettings", "default"))?.doc).toMatchObject({
      changedBy: "ops@example.com",
      changeReason: "onboarding",
    });
    expect(await registry.putSettings(settings, CHANGE)).toEqual({
      ok: false,
      revision: 1,
    });
    // Spread into the options: the call is checked with them.
    await registry.put(client(), CHANGE);
    const { router } = app(registry.clients, TOKENS, {
      ...(await registry.settings()),
    });
    expect((await send(router, { headers: BEARER })).status).toBe(200);
  });

  it("refuses settings partnerVerification would refuse", async () => {
    const registry = registryOver(kept(memoryStore()));
    const base = { publicOrigin: "https://api.example.test" };
    for (const [settings, message] of [
      [{ publicOrigin: "api.example.test" }, "publicOrigin must be an origin"],
      [
        { publicOrigin: "https://api.example.test/v1" },
        "publicOrigin must be an origin",
      ],
      [
        { ...base, tokenEndpoint: "https://api.example.test/token?x=1" },
        "tokenEndpoint must be the token endpoint's URL",
      ],
      [{ ...base, proxies: ["not an address"] }, "proxies:"],
      [
        { ...base, proxies: Array.from({ length: 21 }, () => "10.0.0.1") },
        "proxies must be a list of at most 20",
      ],
      [{ ...base, floor: "never" }, 'floor must be "production"'],
      [{ ...base, replay: {} }, "replay is not a setting"],
      [{ ...base, certificate: "envoy" }, "certificate must be { from }"],
      [
        { ...base, certificate: { from: "envoy", verify: true } },
        "certificate must be { from }",
      ],
      [
        { ...base, certificate: { from: "haproxy" } },
        "certificate.from must be one of rfc9440, envoy",
      ],
      [
        { ...base, certificate: { from: { header: "X-Client-Cert" } } },
        "the header's name in lower case",
      ],
      [
        {
          ...base,
          certificate: { from: { header: "x-client-cert", thumbprint: false } },
        },
        "certificate.from must be a preset or { header, thumbprint? }",
      ],
      [
        {
          ...base,
          certificate: { from: { header: "x-client-cert", parse: "pem" } },
        },
        "certificate.from must be a preset or { header, thumbprint? }",
      ],
    ] as const)
      await expect(
        registry.putSettings(settings as never, CHANGE),
      ).rejects.toThrow(message);
  });

  it("takes a certificate source: a preset, or a header with or without thumbprint", async () => {
    const registry = registryOver(kept(memoryStore()));
    let revision: number | null = null;
    for (const certificate of [
      { from: "envoy" as const },
      { from: { header: "x-client-cert" } },
      { from: { header: "x-client-thumbprint", thumbprint: true as const } },
    ]) {
      const settings = {
        publicOrigin: "https://api.example.test",
        certificate,
      };
      const written = await registry.putSettings(settings, {
        ...CHANGE,
        ifRevision: revision,
      });
      expect(written.ok).toBe(true);
      revision = written.revision ?? null;
      expect(await registry.settings()).toEqual(settings);
    }
  });
});

describe("partnerRegistry: sealed secrets", () => {
  it("seals HMAC secrets at rest by default, and opens them for the client", async () => {
    const store = kept(
      sqliteStore({
        path: sqlitePath(),
        codec: sealedFields({ keys: [KEY_A] }),
      }),
    );
    const registry = registryOver(store);
    await registry.put(
      hmacClient([{ keyId: "h1", secret: HMAC_SECRET }]),
      CHANGE,
    );
    const text = JSON.stringify(
      (await store.get("partnerClient", "acme-orders", { open: false }))?.doc,
    );
    expect(text).toContain("$sealed");
    expect(text).not.toContain(SECRET_TEXT);
    expect((await registry.clients("acme-orders"))?.requestSigning).toEqual({
      alg: "hmac-sha256",
      secrets: [
        { keyId: "h1", secret: HMAC_SECRET, registeredAt: expect.any(Number) },
      ],
    });
  });

  it("answers a secret whose sealing key is gone as never live: signature-unknown-key, logged once, never shown", async () => {
    const path = sqlitePath();
    const first = sqliteStore({ path, codec: sealedFields({ keys: [KEY_A] }) });
    const earlier = partnerRegistry({ store: first });
    await earlier.put(
      hmacClient([{ keyId: "h1", secret: HMAC_SECRET }]),
      CHANGE,
    );
    // The control: with its key, the signed call passes.
    const before = app(earlier.clients, TOKENS);
    const ok = await hmacCall(before.router, HMAC_SECRET, "h1");
    expect(ok.status).toBe(200);
    expect((await verified(ok)).keyId).toBe("h1");
    earlier.close();
    await first.close();

    // The ring lost key A.
    const store = kept(
      sqliteStore({ path, codec: sealedFields({ keys: [KEY_B] }) }),
    );
    const { logger, events } = createTestLogger();
    const registry = registryOver(store, { logger });
    const { router, events: callEvents } = app(registry.clients, TOKENS);
    const refused = await hmacCall(router, HMAC_SECRET, "h1");
    expect(refused.status).toBe(401);
    const answer = await refused.text();
    expect(JSON.parse(answer)).toMatchObject({ code: "signature-unknown-key" });
    expect(registry.unreadable()).toEqual([
      {
        clientId: "acme-orders",
        keyId: "h1",
        reason: "unknown-key",
        sealingKeyId: "seal-a",
        since: expect.any(Number),
      },
    ]);
    const read = await registry.clients("acme-orders");
    expect(read?.requestSigning).toMatchObject({
      alg: "hmac-sha256",
      secrets: [{ keyId: "h1", notAfter: 0 }],
    });
    const secret = hmacSecrets(read)[0].secret;
    expect(secret).toHaveLength(32);
    expect(secret).not.toEqual(HMAC_SECRET);
    expect(secret).not.toEqual(new Uint8Array(32));

    // The document written again as it is stored: the feed names it, it is
    // read again, still does not open, and is not logged again.
    const raw = kept(sqliteStore({ path, codec: RAW }));
    const stored = (await raw.get("partnerClient", "acme-orders"))!;
    expect(
      (await raw.put("partnerClient", "acme-orders", stored.doc, 1)).ok,
    ).toBe(true);
    await eventually(
      async () => (await registry.clients("acme-orders"))?.revision === 2,
    );
    expect((await hmacCall(router, HMAC_SECRET, "h1")).status).toBe(401);
    const logged = events.filter((event: LogEvent) =>
      event.message.includes("does not open"),
    );
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      level: "error",
      fields: {
        warning: "partners.sealed-unreadable",
        client: "acme-orders",
        keyId: "h1",
        sealingKeyId: "seal-a",
      },
    });
    // The secret appears nowhere: not in a log, not in an answer.
    const everything = JSON.stringify([events, callEvents]) + answer;
    expect(everything).not.toContain(SECRET_TEXT);
    expect(everything).not.toContain(HMAC_SECRET.toHex());
    expect(everything).not.toContain(HMAC_SECRET.toBase64());
  });

  it("answers a secret sealed for another client as never live (auth)", async () => {
    const path = sqlitePath();
    const codec = sealedFields({ keys: [KEY_A] });
    const store = kept(sqliteStore({ path, codec }));
    const writer = registryOver(store);
    const other = crypto.getRandomValues(new Uint8Array(32));
    await writer.put(
      hmacClient([{ keyId: "h1", secret: HMAC_SECRET }]),
      CHANGE,
    );
    await writer.put(
      hmacClient([{ keyId: "h1", secret: other }], { id: "beta-orders" }),
      CHANGE,
    );
    // Someone with write access to the database copies beta's sealed value over acme's.
    const raw = kept(sqliteStore({ path, codec: RAW }));
    const acme = (await raw.get("partnerClient", "acme-orders"))!;
    const beta = (await raw.get("partnerClient", "beta-orders"))!;
    const copied = structuredClone(acme.doc) as {
      requestSigning: { secrets: { secret: unknown }[] };
    };
    copied.requestSigning.secrets[0].secret = (
      beta.doc as typeof copied
    ).requestSigning.secrets[0].secret;
    expect((await raw.put("partnerClient", "acme-orders", copied, 1)).ok).toBe(
      true,
    );
    const { logger } = createTestLogger();
    const registry = registryOver(store, { logger });
    const { router } = app(registry.clients, TOKENS);
    for (const secret of [HMAC_SECRET, other]) {
      const response = await hmacCall(router, secret, "h1");
      expect((await problem(response)).code).toBe("signature-unknown-key");
    }
    expect(registry.unreadable()).toMatchObject([
      { clientId: "acme-orders", keyId: "h1", reason: "auth" },
    ]);
  });

  it("does not answer a plain value at a sealed path: the read fails", async () => {
    const path = sqlitePath();
    const raw = kept(sqliteStore({ path, codec: RAW }));
    await raw.put(
      "partnerClient",
      "acme-orders",
      {
        ...client(),
        revision: undefined,
        requestSigning: {
          alg: "hmac-sha256",
          secrets: [{ keyId: "h1", secret: SECRET_TEXT }],
        },
      },
      null,
    );
    const store = kept(
      sqliteStore({ path, codec: sealedFields({ keys: [KEY_A] }) }),
    );
    const registry = registryOver(store);
    await expect(registry.clients("acme-orders")).rejects.toThrow(
      "did not open (unsealed)",
    );
    expect(registry.unreadable()).toEqual([]);
  });
});

describe("rotateCredentials", () => {
  it("adds the new credential, ends the open ones after the overlap, drops those that ended", () => {
    const now = Date.UTC(2026, 11, 24);
    const list = [
      { keyId: "a1", jwk: SIGNING_2.jwk },
      { keyId: "a0", jwk: SIGNING_2.jwk, notAfter: now - 1 },
      { keyId: "a9", jwk: SIGNING_2.jwk, notAfter: now + DAY },
    ];
    expect(
      rotateCredentials(list, { keyId: "a2", jwk: SIGNING_2.jwk }, 7, now),
    ).toEqual([
      { keyId: "a1", jwk: SIGNING_2.jwk, notAfter: now + 7 * DAY },
      { keyId: "a9", jwk: SIGNING_2.jwk, notAfter: now + DAY },
      { keyId: "a2", jwk: SIGNING_2.jwk },
    ]);
    expect(() =>
      rotateCredentials(list, { keyId: "a1", jwk: SIGNING_2.jwk }, 7, now),
    ).toThrow('key id "a1" is already in the list');
    expect(() =>
      rotateCredentials(list, { keyId: "a3", jwk: SIGNING_2.jwk }, 3 as 7, now),
    ).toThrow("overlapDays must be 1, 7 or 30");
  });

  it("keeps both secrets working through the overlap, and only the new one after it", async () => {
    const now = Date.UTC(2026, 11, 24, 12);
    setSystemTime(now);
    const registry = registryOver(kept(memoryStore()));
    await registry.put(
      hmacClient([{ keyId: "h1", secret: HMAC_SECRET }]),
      CHANGE,
    );
    const current = await registry.clients("acme-orders");
    const fresh = crypto.getRandomValues(new Uint8Array(32));
    const secrets = rotateCredentials(
      hmacSecrets(current),
      { keyId: "h2", secret: fresh },
      1,
    );
    await registry.put(hmacClient(secrets), {
      ...CHANGE,
      ifRevision: 1,
      reason: "rotation",
    });
    const { router } = app(registry.clients, TOKENS);
    await eventually(
      async () => (await registry.clients("acme-orders"))?.revision === 2,
    );
    expect((await hmacCall(router, HMAC_SECRET, "h1")).status).toBe(200);
    expect((await hmacCall(router, fresh, "h2")).status).toBe(200);
    setSystemTime(now + DAY);
    const old = await hmacCall(router, HMAC_SECRET, "h1");
    expect((await problem(old)).code).toBe("signature-unknown-key");
    expect((await hmacCall(router, fresh, "h2")).status).toBe(200);
  });
});
