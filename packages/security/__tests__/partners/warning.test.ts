/**
 * The `partners.sealed-unreadable` warning: the engine's `reportWarning()`
 * puts it in `status().warnings` and `onWarning`; a registry given the
 * engine raises it when a sealed signing secret does not open, and an
 * agent's heartbeat carries it to the control plane. The controls: the
 * same registry with its sealing key raises nothing, and one without
 * `security` only logs.
 */
import { afterAll, afterEach, describe, expect, it, jest } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestLogger } from "@bunnery/common";
import { alertRulePreset, memoryDeliveryQueue } from "../../lib/control/index";
import { createSecurity } from "../../lib/index";
import type { SecurityWarning } from "../../lib/index";
import { partnerRegistry } from "../../lib/partners/index";
import type {
  PartnerRegistry,
  PartnerRegistryOptions,
} from "../../lib/partners/index";
import { sealedFields } from "../../lib/sealing/index";
import { sqliteStore } from "../../lib/store/index";
import type { SecurityStoreDriver } from "../../lib/store/index";
import { agentOn, cleanUp, controlPlane } from "../agent/fixture";
import { client, HMAC_SECRET } from "./fixtures";

const KEY_A = { id: "seal-a", key: new Uint8Array(32).fill(3) };
const KEY_B = { id: "seal-b", key: new Uint8Array(32).fill(4) };
const CHANGE = {
  ifRevision: null,
  by: "ops@example.com",
  reason: "onboarding",
};

const closing: { close: () => unknown }[] = [];
const dirs: string[] = [];
afterEach(async () => {
  jest.useRealTimers();
  for (const item of closing.splice(0).reverse()) await item.close();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
afterAll(cleanUp);

/** Closed after the test. */
function kept<T extends { close: () => unknown }>(item: T): T {
  closing.push(item);
  return item;
}

/**
 * A sqlite store holding one HMAC client sealed with key A, opened again
 * with `keys`: key A (it opens) or key B only (it does not).
 */
async function storeWith(keys: (typeof KEY_A)[]): Promise<SecurityStoreDriver> {
  const dir = mkdtempSync(join(tmpdir(), "partners-warning-"));
  dirs.push(dir);
  const path = join(dir, "security.sqlite");
  const first = sqliteStore({ path, codec: sealedFields({ keys: [KEY_A] }) });
  const writer = partnerRegistry({ store: first });
  await writer.put(
    client({
      requestSigning: {
        alg: "hmac-sha256",
        secrets: [{ keyId: "h1", secret: HMAC_SECRET }],
      },
    }),
    CHANGE,
  );
  writer.close();
  await first.close();
  return kept(sqliteStore({ path, codec: sealedFields({ keys }) }));
}

/** A registry, closed after the test. */
function registryOver(options: PartnerRegistryOptions): PartnerRegistry {
  return kept(partnerRegistry({ pollIntervalMs: 10, ...options }));
}

describe("reportWarning()", () => {
  it("puts the warning in status().warnings and onWarning, from since", () => {
    const seen: SecurityWarning[] = [];
    let now = 1_000_000;
    const security = createSecurity({
      policy: { service: "orders" },
      logger: () => {},
      now: () => now,
      onWarning: (warning) => seen.push(warning),
    });
    expect(security.status().warnings).toEqual([]);
    security.reportWarning!(
      "partners.sealed-unreadable",
      "a secret is gone",
      now - 150_000,
    );
    const expected = {
      kind: "partners.sealed-unreadable" as const,
      message: "a secret is gone",
      service: "orders",
      minutes: 3,
      share: 1,
      since: now - 150_000,
    };
    expect(security.status().warnings).toEqual([expected]);
    expect(seen).toEqual([expected]);
    // In force for 5 minutes after it was last raised.
    now += 5 * 60_000 + 1;
    expect(security.status().warnings).toEqual([]);
    // A since after the engine's clock (another clock) counts from now.
    security.reportWarning!(
      "partners.sealed-unreadable",
      "later",
      now + 60_000,
    );
    expect(security.status().warnings[0]).toMatchObject({
      since: now,
      minutes: 1,
    });
  });

  it("refuses another kind, an empty message and a since that is not a number; nothing once closed", () => {
    const security = createSecurity({ policy: {}, logger: () => {} });
    expect(() =>
      security.reportWarning!(
        "store.unavailable" as "partners.sealed-unreadable",
        "x",
      ),
    ).toThrow('reportWarning(): kind must be "partners.sealed-unreadable"');
    expect(() =>
      security.reportWarning!("partners.sealed-unreadable", ""),
    ).toThrow("reportWarning(): message must say what is wrong");
    expect(() =>
      security.reportWarning!("partners.sealed-unreadable", "x", Number.NaN),
    ).toThrow("reportWarning(): since must be when the condition began");
    expect(security.status().warnings).toEqual([]);
    security.close();
    security.reportWarning!("partners.sealed-unreadable", "x");
    expect(security.status().warnings).toEqual([]);
  });
});

describe("partnerRegistry({ security })", () => {
  it("raises partners.sealed-unreadable when a sealed secret does not open", async () => {
    const security = kept(createSecurity({ policy: {}, logger: () => {} }));
    const registry = registryOver({
      store: await storeWith([KEY_B]),
      security,
      logger: () => {},
    });
    await registry.clients("acme-orders");
    const warnings = security.status().warnings;
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      kind: "partners.sealed-unreadable",
      since: registry.unreadable()[0].since,
    });
    expect(warnings[0].message).toContain("1 sealed signing secret");
    expect(warnings[0].message).not.toContain(
      HMAC_SECRET.toBase64({ alphabet: "base64url", omitPadding: true }),
    );
  });

  it("raises it again each minute while unreadable, and never while every secret opens", async () => {
    const unreadableStore = await storeWith([KEY_B]);
    const readableStore = await storeWith([KEY_A]);
    jest.useFakeTimers();
    const raised = { unreadable: 0, readable: 0 };
    const engine = (counter: keyof typeof raised) =>
      kept(
        createSecurity({
          policy: {},
          logger: () => {},
          onWarning: () => {
            raised[counter] += 1;
          },
        }),
      );
    const failing = registryOver({
      store: unreadableStore,
      security: engine("unreadable"),
      logger: () => {},
      pollIntervalMs: 30_000,
    });
    const healthy = registryOver({
      store: readableStore,
      security: engine("readable"),
      logger: () => {},
      pollIntervalMs: 30_000,
    });
    await failing.clients("acme-orders");
    expect(await healthy.clients("acme-orders")).toBeDefined();
    expect(raised).toEqual({ unreadable: 1, readable: 0 });
    jest.advanceTimersByTime(60_000);
    expect(raised).toEqual({ unreadable: 2, readable: 0 });
    jest.advanceTimersByTime(60_000);
    expect(raised).toEqual({ unreadable: 3, readable: 0 });
  });

  it("the control: with its sealing key, nothing is raised", async () => {
    const security = kept(createSecurity({ policy: {}, logger: () => {} }));
    const registry = registryOver({
      store: await storeWith([KEY_B, KEY_A]),
      security,
      logger: () => {},
    });
    expect(await registry.clients("acme-orders")).toBeDefined();
    expect(registry.unreadable()).toEqual([]);
    expect(security.status().warnings).toEqual([]);
  });

  it("without security, only logs", async () => {
    const { logger, events } = createTestLogger();
    const registry = registryOver({ store: await storeWith([KEY_B]), logger });
    await registry.clients("acme-orders");
    expect(
      events.filter(
        (event) => event.fields?.warning === "partners.sealed-unreadable",
      ),
    ).toHaveLength(1);
  });

  it("refuses a security that is not the engine", () => {
    for (const security of ["engine", { reportWarning: 1 }])
      expect(() =>
        partnerRegistry({
          store: sqliteStore({ path: ":memory:" }),
          security: security as PartnerRegistryOptions["security"],
        }),
      ).toThrow(
        "partnerRegistry(): security must be the engine createSecurity() returns",
      );
  });

  it("takes a Security written by hand without reportWarning, and only logs", async () => {
    const { logger, events } = createTestLogger();
    // A hand-written Security may leave the optional method out.
    const handWritten: NonNullable<PartnerRegistryOptions["security"]> = {};
    const registry = registryOver({
      store: await storeWith([KEY_B]),
      security: handWritten,
      logger,
    });
    expect(await registry.clients("acme-orders")).toBeDefined();
    expect(registry.unreadable()).toHaveLength(1);
    expect(
      events.filter(
        (event) => event.fields?.warning === "partners.sealed-unreadable",
      ),
    ).toHaveLength(1);
    expect(
      events.filter((event) =>
        event.message.includes("the engine refused the warning"),
      ),
    ).toEqual([]);
  });

  it("the control: the same hand-written Security with reportWarning is called", async () => {
    const calls: unknown[][] = [];
    const registry = registryOver({
      store: await storeWith([KEY_B]),
      security: {
        reportWarning: (...args: unknown[]) => {
          calls.push(args);
        },
      },
      logger: () => {},
    });
    await registry.clients("acme-orders");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe("partners.sealed-unreadable");
  });

  it("an agent's heartbeat carries it to the control plane, where an agentWarning rule fires", async () => {
    let queue: ReturnType<typeof memoryDeliveryQueue> | undefined;
    const bodies: string[] = [];
    const cp = await controlPlane({
      alerts: {
        timers: false,
        fetch: async (_url, init) => {
          bodies.push(typeof init.body === "string" ? init.body : "");
          return new Response("", { status: 200 });
        },
        queue: (deliver) =>
          (queue = memoryDeliveryQueue({
            deliver,
            now: () => cp.clock.now(),
            timers: false,
          })),
      },
    });
    const alerts = cp.api.alerts!;
    const security = createSecurity({
      policy: {},
      logger: () => {},
      now: cp.clock.now,
    });
    const { agent } = agentOn(cp, { security });
    await agent.ready;
    await cp.store.put(
      "alertChannel",
      "ops",
      {
        id: "ops",
        name: "Ops",
        type: "webhook",
        url: "https://hooks.example.com/x",
        secret: "s".repeat(43),
      },
      null,
    );
    await cp.store.put(
      "alertRule",
      "partners",
      {
        ...alertRulePreset("feedRefreshFailed", {
          id: "partners",
          scope: "global",
          channels: ["ops"],
        }),
        condition: {
          type: "agentWarning",
          kinds: ["partners.sealed-unreadable"],
        },
      },
      null,
    );
    // The control: nothing unreadable, nothing reported or raised.
    await agent.heartbeat();
    expect(
      (await cp.call("GET", "/agents/checkout-1")).body.reported.warnings,
    ).toEqual([]);
    expect((await alerts.evaluate()).raised).toBe(0);

    const registry = registryOver({
      store: await storeWith([KEY_B]),
      security,
      logger: () => {},
    });
    await registry.clients("acme-orders");
    await agent.heartbeat();
    expect(
      (await cp.call("GET", "/agents/checkout-1")).body.reported.warnings,
    ).toEqual([
      {
        kind: "partners.sealed-unreadable",
        since: expect.any(Number),
        share: 1,
      },
    ]);
    expect((await alerts.evaluate()).raised).toBe(1);
    await queue!.work();
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0])).toMatchObject({
      kind: "rule:partners",
      facts: { warning: "partners.sealed-unreadable", agent: "checkout-1" },
    });
    // Never the client's secret, nor its key id or client id: those stay in the host's log.
    expect(bodies[0]).not.toContain("acme-orders");
    alerts.close();
  });
});
