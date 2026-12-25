/**
 * Acknowledging alerts: a rule's alert is listed while it is open, and
 * after it closed until an operator acknowledged it; acknowledging an open
 * one keeps it listed until it closes. `alerts:acknowledge` is the
 * operator's and up: an analyst reads the list and is refused. Each
 * acknowledgement is audited. A closed alert nobody acknowledged goes
 * after 30 days. The controls: without the acknowledgement a closed alert
 * stays listed; a firing alert opens again with a new id.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { ALERT_RETENTION, memoryDeliveryQueue } from "../../lib/control/index";
import { testApi } from "./helpers";

const MINUTE = 60_000;

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/** An API with alerting and one threshold rule; mia an analyst, oli an operator. */
async function setup() {
  const test = testApi({
    alerts: {
      timers: false,
      fetch: async () => new Response("", { status: 200 }),
      queue: (deliver) =>
        memoryDeliveryQueue({
          deliver,
          now: () => test.clock.now(),
          timers: false,
        }),
    },
  });
  const alerts = test.api.alerts!;
  closers.push(() => alerts.close());
  for (const [operator, role] of [
    ["mia", "analyst"],
    ["oli", "operator"],
  ] as const) {
    await test.call("POST", "/role-bindings", {
      operator,
      role,
      scope: "global",
    });
  }
  await test.store.put(
    "alertRule",
    "blocks",
    {
      id: "blocks",
      title: "Many blocks",
      scope: "global",
      severity: "warning",
      channels: [],
      condition: {
        type: "threshold",
        metric: "requests",
        dims: { action: "block" },
        windowMs: 5 * MINUTE,
        value: 10,
      },
    },
    null,
  );
  /** Counts 12 blocks a minute ago, so the rule fires. */
  const fire = async () => {
    await test.store.addCounters!([
      {
        service: "pay",
        at: test.clock.now() - MINUTE,
        metric: "requests",
        value: 12,
        dims: { action: "block" },
      },
    ]);
  };
  const listed = async (op = "mia") =>
    (await test.call("GET", "/alerts/open", undefined, op)).body.items as {
      id: string;
      closedAt?: number;
      acknowledgedAt?: number;
      acknowledgedBy?: string;
    }[];
  return { ...test, alerts, fire, listed };
}

describe("acknowledging alerts", () => {
  it("a closed alert stays listed until acknowledged, then is gone", async () => {
    const t = await setup();
    await t.fire();
    await t.alerts.evaluate();
    const [open] = await t.listed();
    expect(open!.id).toMatch(/^[a-f\d]{32}$/);
    expect(open!.closedAt).toBeUndefined();
    t.clock.advance(10 * MINUTE);
    expect((await t.alerts.evaluate()).closed).toBe(1);
    // The control: closed, and still listed.
    const [closed] = await t.listed();
    expect(closed).toMatchObject({ id: open!.id, closedAt: t.clock.now() });
    expect(t.alerts.stats().open).toBe(0);
    const ack = await t.call(
      "POST",
      `/alerts/open/${open!.id}/acknowledge`,
      { reason: "looked into it" },
      "oli",
    );
    expect(ack.status).toBe(200);
    expect(ack.body).toMatchObject({
      id: open!.id,
      acknowledgedAt: t.clock.now(),
      acknowledgedBy: "oli",
    });
    expect(await t.listed()).toEqual([]);
    // Audited, with the reason.
    const audit = await t.call("GET", "/audit?limit=50");
    expect(JSON.stringify(audit.body)).toContain("alert.acknowledge");
    expect(JSON.stringify(audit.body)).toContain("looked into it");
  });

  it("an open alert acknowledged stays listed until it closes, then goes", async () => {
    const t = await setup();
    await t.fire();
    await t.alerts.evaluate();
    const [open] = await t.listed();
    const ack = await t.call(
      "POST",
      `/alerts/open/${open!.id}/acknowledge`,
      {},
      "oli",
    );
    expect(ack.status).toBe(200);
    expect(await t.listed()).toEqual([
      expect.objectContaining({ id: open!.id, acknowledgedBy: "oli" }),
    ]);
    // Acknowledged again: who and when stay the first.
    t.clock.advance(MINUTE);
    const again = await t.call(
      "POST",
      `/alerts/open/${open!.id}/acknowledge`,
      {},
      "alice",
    );
    expect(again.body.acknowledgedBy).toBe("oli");
    t.clock.advance(10 * MINUTE);
    await t.alerts.evaluate();
    expect(await t.listed()).toEqual([]);
  });

  it("a closed alert firing again opens anew, with its own id", async () => {
    const t = await setup();
    await t.fire();
    await t.alerts.evaluate();
    const [first] = await t.listed();
    t.clock.advance(10 * MINUTE);
    await t.alerts.evaluate();
    await t.fire();
    expect((await t.alerts.evaluate()).raised).toBe(1);
    const items = await t.listed();
    expect(items).toHaveLength(1);
    expect(items[0]!.id).not.toBe(first!.id);
    expect(items[0]!.closedAt).toBeUndefined();
  });

  it("alerts:acknowledge is the operator's: an analyst is refused, an unknown id is a 404", async () => {
    const t = await setup();
    await t.fire();
    await t.alerts.evaluate();
    const [open] = await t.listed();
    const refused = await t.call(
      "POST",
      `/alerts/open/${open!.id}/acknowledge`,
      {},
      "mia",
    );
    expect(refused.status).toBe(403);
    expect((await t.listed())[0]!.acknowledgedAt).toBeUndefined();
    const missing = await t.call(
      "POST",
      `/alerts/open/${"0".repeat(32)}/acknowledge`,
      {},
      "oli",
    );
    expect(missing.status).toBe(404);
    const malformed = await t.call(
      "POST",
      "/alerts/open/not-an-id/acknowledge",
      {},
      "oli",
    );
    expect(malformed.status).toBe(400);
  });

  it("a closed alert nobody acknowledged goes after 30 days", async () => {
    const t = await setup();
    await t.fire();
    await t.alerts.evaluate();
    t.clock.advance(10 * MINUTE);
    await t.alerts.evaluate();
    t.clock.advance(ALERT_RETENTION.maxAgeMs - MINUTE);
    expect(await t.listed()).toHaveLength(1);
    t.clock.advance(2 * MINUTE);
    expect(await t.listed()).toEqual([]);
  });
});
