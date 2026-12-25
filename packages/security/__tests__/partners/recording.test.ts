/**
 * `partnerVerification({ record })`: one event per refusal (a call's and
 * the token endpoint's), one per verified call, and a client's call from
 * an address it had not called from before, never its first. The address
 * memory is shared through the engine's store when `security` is given,
 * keyed by the policy's IPv6 prefix. The controls: a known address and a
 * first address record no `partner.newAddress`; a `record` that throws
 * leaves the call alone.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { createSecurity } from "../../lib/index";
import type { SharedStateStore } from "../../lib/index";
import { issueClientSecret } from "../../lib/partners/index";
import type { PartnerClient, PartnerEvent } from "../../lib/partners/index";
import { app, client, INTERNAL, PARTNER_IP, send } from "./fixtures";

const BEARER = { authorization: "Bearer tok-1" };
const TOKENS = { "tok-1": { clientId: "acme-orders" } };
const only = (c: PartnerClient) => (id: string) =>
  id === c.id ? c : undefined;
const SECRET = "a-fleet-secret-of-at-least-32-bytes-long!";

const closing: { close: () => unknown }[] = [];
afterEach(() => {
  for (const item of closing.splice(0)) item.close();
});

/** A shared store whose counters live in one map, as two processes sharing it see them. */
function sharedStore(counters = new Map<string, number>()): SharedStateStore & {
  readonly counters: Map<string, number>;
} {
  return {
    counters,
    name: "map",
    throttle: { name: "t", increment: () => 1, get: () => 0 },
    intervals: { sync: 1e9, poll: 1e9, reconcile: 1e9 },
    get: async () => undefined,
    getMany: async (keys) => keys.map(() => undefined),
    set: async () => {},
    increment: async (key, by) => {
      const next = (counters.get(key) ?? 0) + by;
      counters.set(key, next);
      return next;
    },
    touch: async () => {},
    pfAdd: async () => true,
    pfCount: async () => 0,
    health: () => ({ healthy: true, failingSince: undefined, failures: 0 }),
    close: async () => {},
  };
}

/** Waits for the address memory's store reads to settle. */
const settle = () => Bun.sleep(5);

describe("partner.refused and partner.request", () => {
  it("records each refusal once, with its code, status, client and address; a verified call as partner.request", async () => {
    const events: PartnerEvent[] = [];
    const c = client();
    const { router } = app(only(c), TOKENS, {
      record: (event) => events.push(event),
    });
    // No token: no client is recorded.
    expect((await send(router, {})).status).toBe(401);
    // A bad signature: the client is known.
    expect(
      (
        await send(router, {
          headers: BEARER,
          tamper: (r) => {
            const h = new Headers(r.headers);
            h.set("signature", "sig=:AAAA:");
            return new Request(r.url, { method: r.method, headers: h });
          },
        })
      ).status,
    ).toBe(401);
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    expect(events.map((e) => [e.type, e.code, e.client])).toEqual([
      ["partner.refused", "token-missing", undefined],
      ["partner.refused", "signature-malformed", "acme-orders"],
      ["partner.request", undefined, "acme-orders"],
    ]);
    expect(events[1]).toMatchObject({
      endpoint: "requests",
      partner: "acme",
      status: 401,
      address: PARTNER_IP,
      addressKey: PARTNER_IP,
      method: "GET",
      path: "/partner/orders",
    });
    expect(events[2]).toMatchObject({ keyId: "k1" });
    expect(Object.isFrozen(events[0])).toBe(true);
  });

  it("an inactive client's refusal names it; an unknown one's does not", async () => {
    const events: PartnerEvent[] = [];
    const { router } = app(
      (id) => (id === "acme-orders" ? client({ active: false }) : undefined),
      { ...TOKENS, "tok-2": { clientId: "made-up" } },
      { record: (event) => events.push(event) },
    );
    await send(router, { headers: BEARER });
    await send(router, { headers: { authorization: "Bearer tok-2" } });
    expect(events.map((e) => [e.code, e.client])).toEqual([
      ["client-inactive", "acme-orders"],
      ["client-unknown", undefined],
    ]);
  });

  it("the token endpoint's refusals are recorded under endpoint token, with the reason", async () => {
    const events: PartnerEvent[] = [];
    const issued = issueClientSecret({ keyId: "s1" });
    const c = client({
      clientAuth: { method: "client_secret", secrets: [issued.credential] },
    });
    const { router } = app(only(c), {}, { record: (e) => events.push(e) });
    const response = await router.fetch(
      new Request(`${INTERNAL}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: "acme-orders",
          client_secret: "wrong",
        }).toString(),
      }),
      { remoteAddress: PARTNER_IP },
    );
    expect(response.status).toBe(401);
    expect(events).toEqual([
      expect.objectContaining({
        type: "partner.refused",
        endpoint: "token",
        client: "acme-orders",
        code: "client-secret-invalid",
        status: 401,
        address: PARTNER_IP,
        path: "/oauth/token",
      }),
    ]);
    // The secret sent is nowhere in the event.
    expect(JSON.stringify(events)).not.toContain(issued.secret);
  });

  it("a token-endpoint authentication is recorded as partner.request under endpoint token, with the key id", async () => {
    const events: PartnerEvent[] = [];
    const issued = issueClientSecret({ keyId: "s1" });
    const c = client({
      clientAuth: { method: "client_secret", secrets: [issued.credential] },
    });
    const { router } = app(only(c), {}, { record: (e) => events.push(e) });
    const response = await router.fetch(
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
    expect(response.status).toBe(200);
    expect(events).toEqual([
      expect.objectContaining({
        type: "partner.request",
        endpoint: "token",
        client: "acme-orders",
        keyId: "s1",
        address: PARTNER_IP,
      }),
    ]);
    expect(JSON.stringify(events)).not.toContain(issued.secret);
  });

  it("a record that throws is logged, and the call goes on", async () => {
    const { router, events } = app(only(client()), TOKENS, {
      record: () => {
        throw new Error("sink down");
      },
    });
    expect((await send(router, { headers: BEARER })).status).toBe(200);
    expect(
      events.some((e) =>
        String(e.message).includes("record threw; the event was dropped"),
      ),
    ).toBe(true);
  });

  it("refuses a record that is not a function, and a security that is not the engine", () => {
    expect(() => app(only(client()), TOKENS, { record: 1 as never })).toThrow(
      "partnerVerification(): record must be a function",
    );
    expect(() =>
      app(only(client()), TOKENS, {
        record: () => {},
        security: {} as never,
      }),
    ).toThrow("partnerVerification(): security must be the engine");
  });
});

describe("partner.newAddress", () => {
  it("not for the first address; for a later new one, once; not for a known one", async () => {
    const events: PartnerEvent[] = [];
    const { router } = app(only(client()), TOKENS, {
      record: (event) => events.push(event),
    });
    const newAddresses = () =>
      events.filter((e) => e.type === "partner.newAddress");
    await send(router, { headers: BEARER, from: "203.0.113.9" });
    await send(router, { headers: BEARER, from: "203.0.113.9" });
    // The control: the first address, and the same again, are learned.
    expect(newAddresses()).toEqual([]);
    await send(router, { headers: BEARER, from: "198.51.100.4" });
    await send(router, { headers: BEARER, from: "198.51.100.4" });
    expect(newAddresses()).toEqual([
      expect.objectContaining({
        client: "acme-orders",
        address: "198.51.100.4",
        addressKey: "198.51.100.4",
      }),
    ]);
    // A refused call never teaches an address.
    await send(router, { from: "192.0.2.77" });
    await send(router, { headers: BEARER, from: "192.0.2.77" });
    expect(newAddresses()).toHaveLength(2);
  });

  it("an IPv6 address counts by its network: /64 by default, the engine's prefix when given", async () => {
    const run = async (prefix: number | undefined) => {
      const events: PartnerEvent[] = [];
      const security =
        prefix === undefined
          ? undefined
          : createSecurity({
              policy: { keys: { ipv6Prefix: prefix } },
              logger: () => {},
            });
      if (security !== undefined) closing.push(security);
      const { router } = app(only(client()), TOKENS, {
        record: (event) => events.push(event),
        ...(security === undefined ? {} : { security }),
      });
      await send(router, { headers: BEARER, from: "2001:db8:1:2::1" });
      await send(router, { headers: BEARER, from: "2001:db8:1:2::99" });
      return events.filter((e) => e.type === "partner.newAddress");
    };
    expect(await run(undefined)).toEqual([]);
    expect(await run(128)).toEqual([
      expect.objectContaining({ addressKey: "2001:db8:1:2::99" }),
    ]);
  });

  it("with security, a second process sharing the store knows what the first learned", async () => {
    const counters = new Map<string, number>();
    const engine = () => {
      const e = createSecurity({
        policy: {},
        logger: () => {},
        store: sharedStore(counters),
        secret: SECRET,
      });
      closing.push(e);
      return e;
    };
    const first: PartnerEvent[] = [];
    const second: PartnerEvent[] = [];
    const a = app(only(client()), TOKENS, {
      record: (e) => first.push(e),
      security: engine(),
    });
    const b = app(only(client()), TOKENS, {
      record: (e) => second.push(e),
      security: engine(),
    });
    await send(a.router, { headers: BEARER, from: "203.0.113.9" });
    await settle();
    // The second process's first call, from the address the first learned: known.
    await send(b.router, { headers: BEARER, from: "203.0.113.9" });
    await settle();
    // From another address: new, though it is this process's first.
    await send(b.router, { headers: BEARER, from: "198.51.100.4" });
    await settle();
    expect(first.filter((e) => e.type === "partner.newAddress")).toEqual([]);
    expect(second.filter((e) => e.type === "partner.newAddress")).toEqual([
      expect.objectContaining({ address: "198.51.100.4" }),
    ]);
    // The keys hold no client id or address in the clear.
    for (const key of counters.keys()) {
      expect(key).not.toContain("acme-orders");
      expect(key).not.toContain("203.0.113.9");
    }
  });

  it("the control: without security each process learns on its own", async () => {
    const second: PartnerEvent[] = [];
    const a = app(only(client()), TOKENS, { record: () => {} });
    const b = app(only(client()), TOKENS, { record: (e) => second.push(e) });
    await send(a.router, { headers: BEARER, from: "203.0.113.9" });
    await send(b.router, { headers: BEARER, from: "198.51.100.4" });
    expect(second.filter((e) => e.type === "partner.newAddress")).toEqual([]);
  });

  it("a store that fails answers from this process's memory, logged", async () => {
    const failing = sharedStore();
    const broken: SharedStateStore = {
      ...failing,
      increment: async () => {
        throw new Error("store down");
      },
    };
    const security = createSecurity({
      policy: {},
      logger: () => {},
      store: broken,
      secret: SECRET,
    });
    closing.push(security);
    const events: PartnerEvent[] = [];
    const { router, events: logs } = app(only(client()), TOKENS, {
      record: (e) => events.push(e),
      security,
    });
    await send(router, { headers: BEARER, from: "203.0.113.9" });
    await settle();
    await send(router, { headers: BEARER, from: "198.51.100.4" });
    await settle();
    expect(events.filter((e) => e.type === "partner.newAddress")).toHaveLength(
      1,
    );
    expect(
      logs.some((e) =>
        String(e.message).includes("failed a partner address check"),
      ),
    ).toBe(true);
  });
});
