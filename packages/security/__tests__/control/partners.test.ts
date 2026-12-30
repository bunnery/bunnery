/**
 * The partner routes (`/partners/*`): served only with `partners`;
 * `partners:read` (analyst and up) reads, `partners:write` (admin and up)
 * changes. A secret is made by the server and shown once, never answered
 * again nor written to the audit log; it then authenticates at the token
 * endpoint. Rotation sets the old credentials' end; revoking removes one at
 * once. Removing the certificate source is refused while a client relies on
 * a client certificate; under two-person approvals a settings change waits
 * for a second operator. The signature-base tool builds the server's base.
 * Each refusal has its control.
 */
import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { BunRouter } from "@bunnery/common";
import { forwardedClientCertificate, thumbprintOf } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import {
  signatureBase,
  parseSignatureInput,
  signRequest,
} from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";
import {
  analyticsPartnerHook,
  createAnalyticsRecorder,
} from "../../lib/analytics/index";
import { CERTIFICATE_PRESETS } from "../../lib/partners/registry";
import { partnerRegistry, partnerVerification } from "../../lib/partners/index";
import { memoryStore } from "../../lib/store/index";
import { testApi } from "./helpers";

const closers: (() => void)[] = [];
afterEach(() => {
  setSystemTime();
  for (const close of closers.splice(0)) close();
});

const DAY = 86_400_000;

/** A client_secret client that signs with HMAC. */
const SECRET_CLIENT = {
  partner: "acme",
  active: true,
  clientAuth: { method: "client_secret" },
  requestSigning: { alg: "hmac-sha256" },
  tokenBinding: { mode: "none" },
  ipAllowlist: ["203.0.113.0/24"],
} as const;

/** An API with a registry over its store; mia an analyst, vic a viewer, ada an admin, bob a second admin. */
async function setup(options: Parameters<typeof testApi>[0] = {}) {
  const store = memoryStore();
  const registry = partnerRegistry({ store, logger: () => {} });
  closers.push(() => registry.close());
  const t = testApi({
    store,
    partners: registry,
    owners: ["alice", "olga"],
    ...options,
  });
  for (const [operator, role] of [
    ["vic", "viewer"],
    ["mia", "analyst"],
    ["ada", "admin"],
    ["bob", "admin"],
  ] as const) {
    const bound = await t.call("POST", "/role-bindings", {
      operator,
      role,
      scope: "global",
    });
    if (bound.status === 202)
      await t.call(
        "POST",
        `/approvals/${bound.body.id}/approve`,
        { revision: bound.body.revision },
        "olga",
      );
  }
  return { ...t, registry };
}

/** Makes the client `acme-orders` as ada; the answer. */
async function makeClient(
  t: Awaited<ReturnType<typeof setup>>,
  client: Record<string, unknown> = SECRET_CLIENT,
) {
  return await t.call(
    "PUT",
    "/partners/clients/acme-orders",
    { client, revision: null, reason: "onboarding a partner" },
    "ada",
  );
}

describe("serving and permissions", () => {
  it("without partners there are no /partners routes and /meta says so; with them it does", async () => {
    const plain = testApi();
    expect((await plain.call("GET", "/partners/clients")).status).toBe(404);
    expect((await plain.call("GET", "/meta")).body.partners).toBe(false);
    const t = await setup();
    expect((await t.call("GET", "/meta")).body.partners).toBe(true);
    expect((await t.call("GET", "/partners/clients")).status).toBe(200);
  });

  it("refuses a partners option that is not a registry", () => {
    expect(() =>
      testApi({ partners: { clients: () => undefined } as never }),
    ).toThrow(
      "createSecurityApi(): partners must be the registry partnerRegistry({ store }) made",
    );
  });

  it("an analyst reads, a viewer does not, only an admin writes", async () => {
    const t = await setup();
    expect(
      (await t.call("GET", "/partners/clients", undefined, "vic")).status,
    ).toBe(403);
    expect(
      (await t.call("GET", "/partners/clients", undefined, "mia")).status,
    ).toBe(200);
    const refused = await t.call(
      "PUT",
      "/partners/clients/acme-orders",
      { client: SECRET_CLIENT, revision: null, reason: "x" },
      "mia",
    );
    expect(refused.status).toBe(403);
    expect((await makeClient(t)).status).toBe(201);
  });
});

describe("clients and secrets", () => {
  it("makes the secrets a new client needs, shows them once, and they authenticate", async () => {
    const t = await setup();
    const made = await makeClient(t);
    expect(made.status).toBe(201);
    const issued = made.body.issued as {
      keyId: string;
      secret: string;
      use: string;
    }[];
    expect(issued.map((entry) => entry.use).sort()).toEqual([
      "client",
      "signing",
    ]);
    // The answer and every later read hold key ids and dates only.
    const clientSecret = issued.find((entry) => entry.use === "client")!;
    const read = await t.call(
      "GET",
      "/partners/clients/acme-orders",
      undefined,
      "mia",
    );
    const text = JSON.stringify([made.body.client, read.body]);
    for (const entry of issued) expect(text).not.toContain(entry.secret);
    expect(text).not.toContain('"sha256":');
    expect(read.body.clientAuth).toEqual({
      method: "client_secret",
      secrets: [
        { keyId: clientSecret.keyId, registeredAt: expect.any(Number) },
      ],
    });
    // Nor does the audit log.
    const audit = await t.call("GET", "/audit?limit=50");
    expect(JSON.stringify(audit.body)).toContain("partner.client.put");
    for (const entry of issued)
      expect(JSON.stringify(audit.body)).not.toContain(entry.secret);
    // The secret authenticates at the token endpoint.
    const partners = partnerVerification({
      clients: t.registry.clients,
      token: () => undefined,
      publicOrigin: "https://api.example.com",
      tokenEndpoint: "https://api.example.com/oauth/token",
      replay: memoryReplayStore(),
      floor: "off",
    });
    const router = new BunRouter();
    router.post(
      "/oauth/token",
      partners.tokenEndpoint(() => ({ access_token: "t" })),
    );
    const token = (secret: string) =>
      router.fetch(
        new Request("http://10.0.0.7/oauth/token", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            client_id: "acme-orders",
            client_secret: secret,
          }).toString(),
        }),
        { remoteAddress: "203.0.113.9" },
      );
    const good = await token(clientSecret.secret);
    expect(good.status).toBe(200);
    expect((await token("not-the-secret")).status).toBe(401);
  });

  it("an update keeps the secrets; a stale revision is a 409 with the current client; a refused client a 422 with its issues", async () => {
    const t = await setup();
    const made = await makeClient(t);
    const changed = await t.call(
      "PUT",
      "/partners/clients/acme-orders",
      {
        client: { ...SECRET_CLIENT, active: false },
        revision: made.body.client.revision,
        reason: "paused",
      },
      "ada",
    );
    expect(changed.status).toBe(200);
    expect(changed.body.issued).toEqual([]);
    expect(changed.body.client.active).toBe(false);
    expect(changed.body.client.clientAuth).toEqual(made.body.client.clientAuth);
    const stale = await t.call(
      "PUT",
      "/partners/clients/acme-orders",
      {
        client: SECRET_CLIENT,
        revision: made.body.client.revision,
        reason: "x",
      },
      "ada",
    );
    expect(stale.status).toBe(409);
    expect(stale.body.current.revision).toBe(changed.body.client.revision);
    const refused = await t.call(
      "PUT",
      "/partners/clients/other",
      {
        client: { ...SECRET_CLIENT, ipAllowlist: ["0.0.0.0/0"] },
        revision: null,
        reason: "x",
      },
      "ada",
    );
    expect(refused.status).toBe(422);
    expect(refused.body.issues[0].path).toEqual(["ipAllowlist", 0]);
  });

  it("rotation ends the old secret after the overlap; three live at most; revoke removes one; the last one stays", async () => {
    const t = await setup();
    const made = await makeClient(t);
    const first = made.body.issued.find(
      (e: { use: string }) => e.use === "client",
    ).keyId;
    const rotated = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "client", overlapDays: 1, reason: "rotation" },
      "ada",
    );
    expect(rotated.status).toBe(201);
    // The control: only the overlaps offered.
    const odd = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "client", overlapDays: 3, reason: "rotation" },
      "ada",
    );
    expect(odd.status).toBe(400);
    expect(rotated.body.secret).toMatch(/^[\w-]{43}$/);
    const secrets = rotated.body.client.clientAuth.secrets;
    expect(secrets).toEqual([
      {
        keyId: first,
        notAfter: t.clock.now() + DAY,
        registeredAt: expect.any(Number),
      },
      { keyId: rotated.body.keyId, registeredAt: expect.any(Number) },
    ]);
    await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "client", reason: "again" },
      "ada",
    );
    const full = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "client", reason: "again" },
      "ada",
    );
    expect(full.status).toBe(409);
    // Once the first has ended it no longer counts.
    t.clock.advance(DAY + 1);
    const after = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "client", reason: "again" },
      "ada",
    );
    expect(after.status).toBe(201);
    expect(
      after.body.client.clientAuth.secrets.map(
        (e: { keyId: string }) => e.keyId,
      ),
    ).not.toContain(first);
    // Revoke.
    const revoked = await t.call(
      "POST",
      `/partners/clients/acme-orders/secrets/${rotated.body.keyId}/revoke`,
      { reason: "leaked" },
      "ada",
    );
    expect(revoked.status).toBe(200);
    expect(JSON.stringify(revoked.body)).not.toContain(rotated.body.keyId);
    expect(
      (
        await t.call(
          "POST",
          "/partners/clients/acme-orders/secrets/nope/revoke",
          { reason: "x" },
          "ada",
        )
      ).status,
    ).toBe(404);
    // The signing secret is the only one of its kind: it stays.
    const signing = made.body.issued.find(
      (e: { use: string }) => e.use === "signing",
    ).keyId;
    const last = await t.call(
      "POST",
      `/partners/clients/acme-orders/secrets/${signing}/revoke`,
      { reason: "x" },
      "ada",
    );
    expect(last.status).toBe(422);
  });

  it("making a secret needs a step-up: refused under two-person approvals with no hook; no secret is made", async () => {
    const t = await setup({
      approvals: "two-person",
      allowWithoutStepUp: undefined,
    });
    const refused = await makeClient(t);
    expect(refused.status).toBe(403);
    expect(await t.registry.clients("acme-orders")).toBeUndefined();
    // The control: a client that needs no secret is made.
    const { publicKey } = generateKeyPairSync("ed25519");
    const made = await makeClient(t, {
      ...SECRET_CLIENT,
      clientAuth: {
        method: "private_key_jwt",
        keys: [
          {
            jwk: {
              kty: "OKP",
              crv: "Ed25519",
              x: publicKey.export({ format: "jwk" }).x,
            },
          },
        ],
      },
      requestSigning: { alg: "off" },
    });
    expect(made.status).toBe(201);
    expect(made.body.issued).toEqual([]);
  });

  it("issuing a secret for a method the client does not use is a 409", async () => {
    const t = await setup();
    const { publicKey } = generateKeyPairSync("ed25519");
    const x = publicKey.export({ format: "jwk" }).x!;
    await makeClient(t, {
      ...SECRET_CLIENT,
      clientAuth: {
        method: "private_key_jwt",
        keys: [{ jwk: { kty: "OKP", crv: "Ed25519", x } }],
      },
      requestSigning: { alg: "off" },
    });
    const refused = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "client", reason: "x" },
      "ada",
    );
    expect(refused.status).toBe(409);
  });

  it("deleting needs the revision read", async () => {
    const t = await setup();
    const made = await makeClient(t);
    const stale = await t.call(
      "DELETE",
      `/partners/clients/acme-orders?revision=${made.body.client.revision + 5}&reason=gone`,
      undefined,
      "ada",
    );
    expect(stale.status).toBe(409);
    const removed = await t.call(
      "DELETE",
      `/partners/clients/acme-orders?revision=${made.body.client.revision}&reason=gone`,
      undefined,
      "ada",
    );
    expect(removed.status).toBe(204);
    expect(await t.registry.clients("acme-orders")).toBeUndefined();
  });

  it("each credential's last use is read from partners.requests", async () => {
    const t = await setup();
    const made = await makeClient(t);
    const key = made.body.issued.find(
      (e: { use: string }) => e.use === "client",
    ).keyId;
    const at = t.clock.now() - 5 * 60_000;
    await t.store.addCounters!([
      {
        service: "api",
        at,
        metric: "partners.requests",
        value: 3,
        dims: { client: "acme-orders", key },
      },
    ]);
    const read = await t.call(
      "GET",
      "/partners/clients/acme-orders",
      undefined,
      "mia",
    );
    expect(read.body.clientAuth.secrets[0].lastUsedAt).toBe(at - (at % 60_000));
    // The control: the signing secret was never counted.
    expect(read.body.requestSigning.secrets[0].lastUsedAt).toBeUndefined();
  });

  it("answers when each credential was first stored, and keeps it through a rotation", async () => {
    const t = await setup();
    const first = new Date("2026-12-01T10:00:00Z").getTime();
    setSystemTime(first);
    const made = await makeClient(t);
    expect(made.status).toBe(201);
    expect(made.body.client.clientAuth.secrets[0].registeredAt).toBe(first);
    expect(made.body.client.requestSigning.secrets[0].registeredAt).toBe(first);
    const later = first + 2 * DAY;
    setSystemTime(later);
    const issued = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "client", reason: "rotation" },
      "ada",
    );
    expect(issued.status).toBe(201);
    const read = await t.call(
      "GET",
      "/partners/clients/acme-orders",
      undefined,
      "mia",
    );
    const secrets = read.body.clientAuth.secrets as {
      keyId: string;
      registeredAt?: number;
    }[];
    expect(secrets.map((entry) => entry.registeredAt)).toEqual([first, later]);
    expect(secrets[1]!.keyId).toBe(issued.body.keyId);
    // The control: the signing secret, untouched, keeps its first value.
    expect(read.body.requestSigning.secrets[0].registeredAt).toBe(first);
  });

  it("the list says each credential's last use too, as the client's own page does", async () => {
    const t = await setup();
    const made = await makeClient(t);
    const key = made.body.issued.find(
      (e: { use: string }) => e.use === "client",
    ).keyId;
    const at = t.clock.now() - 5 * 60_000;
    await t.store.addCounters!([
      {
        service: "api",
        at,
        metric: "partners.requests",
        value: 3,
        dims: { client: "acme-orders", key },
      },
      // Another client's use of the same key id is not this one's.
      {
        service: "api",
        at: at + 60_000,
        metric: "partners.requests",
        value: 1,
        dims: { client: "someone-else", key },
      },
    ]);
    const list = await t.call("GET", "/partners/clients", undefined, "mia");
    expect(list.status).toBe(200);
    const [item] = list.body.items;
    expect(item.id).toBe("acme-orders");
    expect(item.clientAuth.secrets[0].lastUsedAt).toBe(at - (at % 60_000));
    // The control: the signing secret was never counted.
    expect(item.requestSigning.secrets[0].lastUsedAt).toBeUndefined();
    const one = await t.call(
      "GET",
      "/partners/clients/acme-orders",
      undefined,
      "mia",
    );
    expect(item.clientAuth.secrets[0].lastUsedAt).toBe(
      one.body.clientAuth.secrets[0].lastUsedAt,
    );
  });
});

describe("a client's last call (lastUsedAt)", () => {
  /** A `partners.requests` row of `client`, counted at `at`. */
  function call(
    client: string,
    key: string,
    at: number,
    endpoint: "requests" | "token" = "requests",
  ) {
    return {
      service: "api",
      at,
      metric: "partners.requests",
      value: 1,
      dims: { client, key, endpoint },
    };
  }

  /** The minute `at` falls in. */
  const minuteOf = (at: number) => at - (at % 60_000);

  /** Makes the client `id` as ada, with a second signing secret; its signing key ids. */
  async function clientWithTwoSigningSecrets(
    t: Awaited<ReturnType<typeof setup>>,
  ): Promise<{ first: string; second: string; signIn: string }> {
    const made = await makeClient(t);
    const issued = made.body.issued as { use: string; keyId: string }[];
    const second = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "signing", reason: "rotation" },
      "ada",
    );
    expect(second.status).toBe(201);
    return {
      first: issued.find((entry) => entry.use === "signing")!.keyId,
      second: second.body.keyId as string,
      signIn: issued.find((entry) => entry.use === "client")!.keyId,
    };
  }

  /** The client `acme-orders` as the list and its own page answer it. */
  async function read(t: Awaited<ReturnType<typeof setup>>) {
    const list = await t.call("GET", "/partners/clients", undefined, "mia");
    expect(list.status).toBe(200);
    const one = await t.call(
      "GET",
      "/partners/clients/acme-orders",
      undefined,
      "mia",
    );
    expect(one.status).toBe(200);
    const item = (list.body.items as { id: string }[]).find(
      (entry) => entry.id === "acme-orders",
    ) as Record<string, any>;
    return { item, one: one.body as Record<string, any> };
  }

  it("signed calls on two credentials: the later one, in the list and on the client's page", async () => {
    const t = await setup();
    const keys = await clientWithTwoSigningSecrets(t);
    const earlier = t.clock.now() - 40 * 60_000;
    const later = t.clock.now() - 5 * 60_000;
    await t.store.addCounters!([
      call("acme-orders", keys.first, earlier),
      call("acme-orders", keys.second, later),
    ]);
    const { item, one } = await read(t);
    expect(item.lastUsedAt).toBe(minuteOf(later));
    expect(one.lastUsedAt).toBe(minuteOf(later));
    // The control: each credential keeps its own, so the client's is not just the first's.
    const signing = one.requestSigning.secrets as {
      keyId: string;
      lastUsedAt?: number;
    }[];
    expect(signing.find((e) => e.keyId === keys.first)?.lastUsedAt).toBe(
      minuteOf(earlier),
    );
    expect(item.lastUsedAt).not.toBe(minuteOf(earlier));
  });

  it("a client with only token requests has none; the same rows as calls give one", async () => {
    const t = await setup();
    const keys = await clientWithTwoSigningSecrets(t);
    const at = t.clock.now() - 5 * 60_000;
    await t.store.addCounters!([call("acme-orders", keys.signIn, at, "token")]);
    const { item, one } = await read(t);
    expect(item.lastUsedAt).toBeUndefined();
    expect(one.lastUsedAt).toBeUndefined();
    // The credential that signed in still says when it was used.
    expect(one.clientAuth.secrets[0].lastUsedAt).toBe(minuteOf(at));
    // The negative control: the same row counted as a call is the client's last call.
    await t.store.addCounters!([call("acme-orders", keys.signIn, at)]);
    expect((await read(t)).one.lastUsedAt).toBe(minuteOf(at));
  });

  it("a token request after the last call never moves it", async () => {
    const t = await setup();
    const keys = await clientWithTwoSigningSecrets(t);
    const called = t.clock.now() - 30 * 60_000;
    const token = t.clock.now() - 2 * 60_000;
    await t.store.addCounters!([
      call("acme-orders", keys.first, called),
      call("acme-orders", keys.signIn, token, "token"),
    ]);
    const { item, one } = await read(t);
    expect(item.lastUsedAt).toBe(minuteOf(called));
    expect(one.lastUsedAt).toBe(minuteOf(called));
    // The negative control: a later call does move it.
    await t.store.addCounters!([call("acme-orders", keys.second, token)]);
    expect((await read(t)).one.lastUsedAt).toBe(minuteOf(token));
  });

  it("a client never seen has none, while another client's calls are its own", async () => {
    const t = await setup();
    const keys = await clientWithTwoSigningSecrets(t);
    const at = t.clock.now() - 5 * 60_000;
    await t.store.addCounters!([call("example-billing", keys.first, at)]);
    const { item, one } = await read(t);
    expect(item.lastUsedAt).toBeUndefined();
    expect(one.lastUsedAt).toBeUndefined();
    // The negative control: once it calls, it has one.
    await t.store.addCounters!([call("acme-orders", keys.first, at)]);
    expect((await read(t)).item.lastUsedAt).toBe(minuteOf(at));
  });

  it("an unsigned call that verified counts, as key (none)", async () => {
    const t = await setup();
    await makeClient(t, { ...SECRET_CLIENT, requestSigning: { alg: "off" } });
    const at = t.clock.now() - 5 * 60_000;
    await t.store.addCounters!([call("acme-orders", "(none)", at)]);
    expect((await read(t)).one.lastUsedAt).toBe(minuteOf(at));
  });

  it("past six hours it is read at the hour", async () => {
    const t = await setup();
    const keys = await clientWithTwoSigningSecrets(t);
    const HOUR = 3_600_000;
    const at = t.clock.now() - 3 * DAY - 90 * 60_000;
    await t.store.addCounters!([call("acme-orders", keys.first, at)]);
    // Only the minute row: past six hours the minute tier is not read.
    expect((await read(t)).one.lastUsedAt).toBeUndefined();
    await t.store.rollup!("minute", "hour", t.clock.now());
    expect((await read(t)).one.lastUsedAt).toBe(at - (at % HOUR));
    // A finer tier's answer stands over a coarser one's.
    const recent = t.clock.now() - 10 * 60_000;
    await t.store.addCounters!([call("acme-orders", keys.second, recent)]);
    expect((await read(t)).item.lastUsedAt).toBe(minuteOf(recent));
  });

  it("past fourteen days it is read at the day, and past ninety not at all", async () => {
    const t = await setup();
    const keys = await clientWithTwoSigningSecrets(t);
    const old = t.clock.now() - 100 * DAY;
    await t.store.addCounters!([call("acme-orders", keys.first, old)]);
    await t.store.rollup!("minute", "hour", t.clock.now());
    await t.store.rollup!("hour", "day", t.clock.now());
    // Past ninety days: not read.
    expect((await read(t)).one.lastUsedAt).toBeUndefined();
    // The control: thirty days ago is read, at the start of its day.
    const at = t.clock.now() - 30 * DAY - 5 * 3_600_000;
    await t.store.addCounters!([call("acme-orders", keys.second, at)]);
    await t.store.rollup!("minute", "hour", t.clock.now());
    await t.store.rollup!("hour", "day", t.clock.now());
    expect((await read(t)).one.lastUsedAt).toBe(at - (at % DAY));
  });

  it("from a real token request and call through analyticsPartnerHook", async () => {
    const t = await setup();
    const keys = await clientWithTwoSigningSecrets(t);
    const recorder = createAnalyticsRecorder({
      service: "api",
      now: t.clock.now,
    });
    const record = analyticsPartnerHook({ recorder });
    const base = {
      type: "partner.request",
      client: "acme-orders",
      address: "203.0.113.7",
      addressKey: "203.0.113.7",
      method: "POST",
      path: "/partner/orders",
    } as const;
    const called = t.clock.now() - 20 * 60_000;
    record({ ...base, at: called, endpoint: "requests", keyId: keys.first });
    record({
      ...base,
      at: t.clock.now() - 60_000,
      endpoint: "token",
      keyId: keys.signIn,
      path: "/oauth/token",
    });
    await t.store.addCounters!(recorder.flush({ all: true }));
    const { one } = await read(t);
    expect(one.lastUsedAt).toBe(minuteOf(called));
    // The control: the token request was counted, on its credential.
    expect(one.clientAuth.secrets[0].lastUsedAt).toBe(
      minuteOf(t.clock.now() - 60_000),
    );
  });
});

describe("signing secrets that do not open", () => {
  /** A registry whose `unreadable()` names `stuck` (as one whose sealing key is gone would). */
  async function stuckSetup(stuck: string[]) {
    const store = memoryStore();
    const real = partnerRegistry({ store, logger: () => {} });
    closers.push(() => real.close());
    const registry = {
      ...real,
      unreadable: () =>
        stuck.map((keyId) => ({
          clientId: "acme-orders",
          keyId,
          reason: "unknown-key" as const,
          sealingKeyId: "seal-a",
          since: 1,
        })),
    };
    const t = testApi({ store, partners: registry });
    await t.call("PUT", "/partners/clients/acme-orders", {
      client: SECRET_CLIENT,
      revision: null,
      reason: "onboarding",
    });
    await t.call("POST", "/partners/clients/acme-orders/secrets", {
      use: "signing",
      reason: "second",
    });
    const secret = await t.call(
      "POST",
      "/partners/clients/acme-orders/secrets",
      { use: "signing", reason: "third" },
    );
    const keys = secret.body.client.requestSigning.secrets.map(
      (entry: { keyId: string }) => entry.keyId,
    ) as string[];
    return { t, keys };
  }

  it("are marked; a change is refused until they are revoked; revoking one drops them all", async () => {
    // Made readable, then marked: as after a restart without its sealing key.
    const stuck: string[] = [];
    const { t, keys } = await stuckSetup(stuck);
    stuck.push(keys[0], keys[1]);
    const read = await t.call("GET", "/partners/clients/acme-orders");
    expect(read.body.requestSigning.secrets[0]).toMatchObject({
      keyId: keys[0],
      unreadable: true,
    });
    expect(read.body.requestSigning.secrets[2].unreadable).toBeUndefined();
    const unreadable = await t.call("GET", "/partners/unreadable");
    expect(
      unreadable.body.items.map((e: { keyId: string }) => e.keyId),
    ).toEqual([keys[0], keys[1]]);
    // A change, and revoking a readable one, are refused.
    const changed = await t.call("PUT", "/partners/clients/acme-orders", {
      client: { ...SECRET_CLIENT, active: false },
      revision: read.body.revision,
      reason: "x",
    });
    expect(changed.status).toBe(409);
    const other = await t.call(
      "POST",
      `/partners/clients/acme-orders/secrets/${keys[2]}/revoke`,
      { reason: "x" },
    );
    expect(other.status).toBe(409);
    // Revoking a stuck one is the way out, and takes the other with it.
    const revoked = await t.call(
      "POST",
      `/partners/clients/acme-orders/secrets/${keys[0]}/revoke`,
      { reason: "sealing key lost" },
    );
    expect(revoked.status).toBe(200);
    expect(
      revoked.body.requestSigning.secrets.map(
        (e: { keyId: string }) => e.keyId,
      ),
    ).toEqual([keys[2]]);
  });
});

describe("keys and certificates", () => {
  it("registers an Ed25519 key from a PEM, by its thumbprint; refuses another key type", async () => {
    const t = await setup();
    const first = generateKeyPairSync("ed25519").publicKey.export({
      format: "jwk",
    }).x!;
    await makeClient(t, {
      ...SECRET_CLIENT,
      clientAuth: { method: "client_secret" },
      requestSigning: {
        alg: "ed25519",
        keys: [{ keyId: "k1", jwk: { kty: "OKP", crv: "Ed25519", x: first } }],
      },
    });
    const pair = generateKeyPairSync("ed25519");
    const pem = pair.publicKey
      .export({ format: "pem", type: "spki" })
      .toString();
    const added = await t.call(
      "POST",
      "/partners/clients/acme-orders/keys",
      { use: "signing", pem, reason: "rotation" },
      "ada",
    );
    expect(added.status).toBe(201);
    const keys = added.body.requestSigning.keys;
    expect(keys[0]).toMatchObject({
      keyId: "k1",
      notAfter: t.clock.now() + 7 * DAY,
    });
    expect(keys[1].jwk.x).toBe(
      createPublicKey(pem).export({ format: "jwk" }).x,
    );
    expect(keys[1].keyId).toMatch(/^[\w-]{43}$/);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .publicKey.export({ format: "pem", type: "spki" })
      .toString();
    const refused = await t.call(
      "POST",
      "/partners/clients/acme-orders/keys",
      { use: "signing", pem: rsa, reason: "x" },
      "ada",
    );
    expect(refused.status).toBe(400);
    const wrongUse = await t.call(
      "POST",
      "/partners/clients/acme-orders/keys",
      { use: "assertion", pem, reason: "x" },
      "ada",
    );
    expect(wrongUse.status).toBe(409);
  });

  it("previews and registers a certificate by its thumbprint", async () => {
    const ca = testCa();
    closers.push(() => ca.cleanup());
    const certificate = ca.client("acme-orders");
    const t = await setup();
    const preview = await t.call(
      "POST",
      "/partners/certificates/thumbprint",
      { pem: certificate.cert },
      "mia",
    );
    expect(preview.status).toBe(200);
    expect(preview.body.thumbprint).toBe(thumbprintOf(certificate.cert));
    expect(preview.body.notAfter).toBeGreaterThan(t.clock.now());
    expect(
      (
        await t.call(
          "POST",
          "/partners/certificates/thumbprint",
          { pem: "nope" },
          "mia",
        )
      ).status,
    ).toBe(400);
    const other = testCa().client("old");
    await makeClient(t, {
      ...SECRET_CLIENT,
      clientAuth: {
        method: "tls_client_auth",
        thumbprints: [{ thumbprint: thumbprintOf(other.cert) }],
      },
      requestSigning: { alg: "off" },
      tokenBinding: { mode: "certificate" },
    });
    const added = await t.call(
      "POST",
      "/partners/clients/acme-orders/certificates",
      { pem: certificate.cert, reason: "renewed" },
      "ada",
    );
    expect(added.status).toBe(201);
    expect(added.body.clientAuth.thumbprints[1]).toEqual({
      keyId: preview.body.thumbprint,
      thumbprint: preview.body.thumbprint,
      registeredAt: expect.any(Number),
    });
  });
});

describe("settings", () => {
  const SETTINGS = {
    publicOrigin: "https://api.example.com",
    proxies: ["10.0.0.0/8"],
    certificate: { from: "envoy" },
  } as const;

  it("reads none, writes them, and refuses removing the certificate source while a client relies on it", async () => {
    const t = await setup();
    const none = await t.call("GET", "/partners/settings", undefined, "mia");
    expect(none.body.revision).toBeNull();
    const saved = await t.call(
      "PUT",
      "/partners/settings",
      { settings: SETTINGS, revision: null, reason: "setup" },
      "ada",
    );
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      ...SETTINGS,
      changedBy: "ada",
      changeReason: "setup",
    });
    expect(await t.registry.settings()).toEqual({
      ...SETTINGS,
      proxies: ["10.0.0.0/8"],
    });
    const { publicKey } = generateKeyPairSync("ed25519");
    await makeClient(t, {
      ...SECRET_CLIENT,
      requestSigning: {
        alg: "ed25519",
        keys: [
          {
            jwk: {
              kty: "OKP",
              crv: "Ed25519",
              x: publicKey.export({ format: "jwk" }).x,
            },
          },
        ],
      },
      tokenBinding: { mode: "certificate" },
      clientAuth: {
        method: "tls_client_auth",
        thumbprints: [{ thumbprint: "A".repeat(43) }],
      },
    });
    const { certificate: _gone, ...without } = SETTINGS;
    const refused = await t.call(
      "PUT",
      "/partners/settings",
      { settings: without, revision: saved.body.revision, reason: "cleanup" },
      "ada",
    );
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("partner_certificate_source_in_use");
    expect(refused.body.clients).toEqual(["acme-orders"]);
    // The control: once no client relies on it, it may go.
    const doc = await t.call(
      "GET",
      "/partners/clients/acme-orders",
      undefined,
      "ada",
    );
    await t.call(
      "DELETE",
      `/partners/clients/acme-orders?revision=${doc.body.revision}&reason=gone`,
      undefined,
      "ada",
    );
    const allowed = await t.call(
      "PUT",
      "/partners/settings",
      { settings: without, revision: saved.body.revision, reason: "cleanup" },
      "ada",
    );
    expect(allowed.status).toBe(200);
    expect(allowed.body.certificate).toBeUndefined();
  });

  it("refuses settings the registry refuses, as a 422", async () => {
    const t = await setup();
    const refused = await t.call(
      "PUT",
      "/partners/settings",
      {
        settings: { publicOrigin: "https://api.example.com/path" },
        revision: null,
        reason: "x",
      },
      "ada",
    );
    expect(refused.status).toBe(422);
    const header = await t.call(
      "PUT",
      "/partners/settings",
      {
        settings: {
          publicOrigin: "https://api.example.com",
          certificate: { from: { header: "X Bad" } },
        },
        revision: null,
        reason: "x",
      },
      "ada",
    );
    expect(header.status).toBe(422);
  });

  it("under two-person approvals a change waits for a second operator, then lands, audited", async () => {
    const t = await setup({
      approvals: "two-person",
      allowWithoutStepUp: undefined,
    });
    const opened = await t.call(
      "PUT",
      "/partners/settings",
      { settings: SETTINGS, revision: null, reason: "setup" },
      "ada",
    );
    expect(opened.status).toBe(202);
    expect(opened.body.action).toBe("partnerSettings.update");
    expect(await t.registry.settings()).toBeUndefined();
    const self = await t.call(
      "POST",
      `/approvals/${opened.body.id}/approve`,
      { revision: opened.body.revision },
      "ada",
    );
    expect(self.status).toBe(403);
    const approved = await t.call(
      "POST",
      `/approvals/${opened.body.id}/approve`,
      { revision: opened.body.revision },
      "bob",
    );
    expect(approved.status).toBe(200);
    expect((await t.registry.settings())?.publicOrigin).toBe(
      SETTINGS.publicOrigin,
    );
    const audit = await t.call("GET", "/audit?limit=100");
    expect(JSON.stringify(audit.body)).toContain("partner.settings.update");
  });

  it("refuses a certificate source of another shape with the registry's own 422", async () => {
    const t = await setup();
    for (const from of [5, { header: 5 }, { nope: 1 }]) {
      const refused = await t.call(
        "PUT",
        "/partners/settings",
        {
          settings: { ...SETTINGS, certificate: { from } },
          revision: null,
          reason: "setup",
        },
        "ada",
      );
      expect([refused.status, refused.body.code]).toEqual([
        422,
        "invalid_request",
      ]);
      expect(refused.body.detail).toContain("certificate.from must be");
    }
  });

  it("every certificate preset the registry takes is one forwardedClientCertificate knows", () => {
    for (const from of CERTIFICATE_PRESETS)
      expect(() =>
        forwardedClientCertificate({ from, proxies: ["10.0.0.0/8"] }),
      ).not.toThrow();
    // The control: a name it does not know is refused there.
    expect(() =>
      forwardedClientCertificate({
        from: "made-up" as never,
        proxies: ["10.0.0.0/8"],
      }),
    ).toThrow();
  });
});

describe("the signature-base tool", () => {
  it("builds the base the server builds for a signed request; says why when it cannot", async () => {
    const t = await setup();
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const key = pair.privateKey;
    const url = "https://api.example.com/partner/orders?page=2";
    const signed = await signRequest(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      { alg: "ed25519", key, keyId: "k1" },
    );
    const headers = Object.fromEntries(signed.headers.entries());
    const answer = await t.call(
      "POST",
      "/partners/signature-base",
      { method: "post", url, headers },
      "mia",
    );
    expect(answer.status).toBe(200);
    const input = parseSignatureInput(signed.headers.get("signature-input")!)!;
    const [label, chosen] = [...input][0];
    expect(answer.body).toEqual({
      ok: true,
      base: signatureBase(
        { method: "POST", url, headers: signed.headers },
        chosen,
      ),
      label,
      components: [...chosen.components],
    });
    const missing = await t.call(
      "POST",
      "/partners/signature-base",
      { method: "GET", url, headers: {} },
      "mia",
    );
    expect(missing.body).toEqual({
      ok: false,
      error: "the request has no Signature-Input header",
    });
    expect(
      (
        await t.call(
          "POST",
          "/partners/signature-base",
          { method: "GET", url, headers: {} },
          "vic",
        )
      ).status,
    ).toBe(403);
  });
});
