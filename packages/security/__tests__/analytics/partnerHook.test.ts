/**
 * `analyticsPartnerHook`: each partner refusal counted under
 * `partners.refused { client, code }`, each verified call and token
 * request under `partners.requests { client, key, endpoint }`, each new
 * address under
 * `partners.new-address`; refusals and new addresses kept as events in
 * the ring, under the ring's caps. From a real `partnerVerification()`,
 * five refusals in ten minutes open one `partnerFailures` alert, and a
 * sixth opens no second. The controls: without a ring only counters are
 * written; without a redactor the event keeps no method or path.
 */
import { afterEach, describe, expect, it } from "bun:test";
import {
  analyticsPartnerHook,
  createAnalyticsRecorder,
  createEventRing,
  createRedactor,
} from "../../lib/analytics/index";
import { renderMessage } from "../../lib/control/alerts/senders";
import { alertRulePreset, memoryDeliveryQueue } from "../../lib/control/index";
import type { PartnerEvent } from "../../lib/partners/index";
import { testApi } from "../control/helpers";
import { app, client, PARTNER_IP, send } from "../partners/fixtures";

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const MINUTE = 60_000;

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/** A partner event at {@link NOW}. */
function event(overrides: Partial<PartnerEvent>): PartnerEvent {
  return {
    type: "partner.refused",
    at: NOW,
    endpoint: "requests",
    client: "acme-orders",
    partner: "acme",
    code: "signature-invalid",
    status: 401,
    address: PARTNER_IP,
    addressKey: PARTNER_IP,
    method: "POST",
    path: "/partner/orders/9f3a2c7e1b4d6a8f0c2e4b6d8a0f1c3e5b7d9a2c",
    ...overrides,
  };
}

describe("analyticsPartnerHook", () => {
  it("counts refusals, verified calls and new addresses", () => {
    const recorder = createAnalyticsRecorder({
      service: "api",
      now: () => NOW,
    });
    const record = analyticsPartnerHook({ recorder });
    record(event({}));
    record(event({}));
    record(event({ client: undefined, code: "token-missing" }));
    record(
      event({ type: "partner.request", code: undefined, status: undefined }),
    );
    record(
      event({
        type: "partner.request",
        code: undefined,
        status: undefined,
        keyId: "k2",
        endpoint: "token",
      }),
    );
    record(
      event({ type: "partner.newAddress", code: undefined, status: undefined }),
    );
    const rows = recorder
      .flush({ all: true })
      .filter((row) => row.metric.startsWith("partners."))
      .map((row) => [row.metric, row.dims, row.value]);
    expect(rows).toEqual(
      expect.arrayContaining([
        [
          "partners.refused",
          { client: "acme-orders", code: "signature-invalid" },
          2,
        ],
        ["partners.refused", { client: "(none)", code: "token-missing" }, 1],
        [
          "partners.requests",
          { client: "acme-orders", key: "(none)", endpoint: "requests" },
          1,
        ],
        [
          "partners.requests",
          { client: "acme-orders", key: "k2", endpoint: "token" },
          1,
        ],
        [
          "partners.new-address",
          { client: "acme-orders", kind: "ip", subject: PARTNER_IP },
          1,
        ],
      ]),
    );
    expect(rows).toHaveLength(5);
  });

  it("keeps refusals and new addresses as events, never a verified call; redacts the path", () => {
    const recorder = createAnalyticsRecorder({
      service: "api",
      now: () => NOW,
    });
    const ring = createEventRing({ service: "api", now: () => NOW });
    const record = analyticsPartnerHook({
      recorder,
      ring,
      redactor: createRedactor(),
    });
    record(event({ reason: "the signature does not verify" }));
    record(
      event({ type: "partner.request", code: undefined, status: undefined }),
    );
    record(
      event({ type: "partner.newAddress", code: undefined, status: undefined }),
    );
    const events = ring.take(10);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      action: "block",
      rule: "partner:signature-invalid",
      status: 401,
      subjects: { ip: PARTNER_IP },
      sample: {
        method: "POST",
        partner: {
          endpoint: "requests",
          client: "acme-orders",
          partner: "acme",
          code: "signature-invalid",
          reason: "the signature does not verify",
        },
      },
    });
    expect(events[1]).toMatchObject({
      action: "log",
      rule: "partner:new-address",
    });
    // The credential-looking path segment is redacted.
    expect(JSON.stringify(events)).not.toContain(
      "9f3a2c7e1b4d6a8f0c2e4b6d8a0f1c3e5b7d9a2c",
    );
  });

  it("the controls: no ring, only counters; no redactor, no method or path", () => {
    const recorder = createAnalyticsRecorder({
      service: "api",
      now: () => NOW,
    });
    analyticsPartnerHook({ recorder })(event({}));
    expect(recorder.flush({ all: true }).length).toBeGreaterThan(0);
    const ring = createEventRing({ service: "api", now: () => NOW });
    analyticsPartnerHook({ recorder, ring })(event({}));
    const [kept] = ring.take(1);
    expect(kept!.sample).toEqual({
      partner: expect.objectContaining({ code: "signature-invalid" }),
    });
  });

  it("the ring's caps apply: past ten a minute per subject and rule, a refusal is only counted", () => {
    const recorder = createAnalyticsRecorder({
      service: "api",
      now: () => NOW,
    });
    const ring = createEventRing({ service: "api", now: () => NOW, recorder });
    const record = analyticsPartnerHook({ recorder, ring });
    for (let i = 0; i < 12; i++) record(event({}));
    expect(ring.size()).toBe(10);
    const refused = recorder
      .flush({ all: true })
      .find((row) => row.metric === "partners.refused");
    expect(refused?.value).toBe(12);
  });
});

describe("from partnerVerification to an alert", () => {
  it("five refusals of a client in ten minutes open one partnerFailures alert; a sixth opens no second", async () => {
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
    await test.store.put(
      "alertRule",
      "partners",
      alertRulePreset("partnerFailures", {
        id: "partners",
        scope: "global",
        channels: [],
      }),
      null,
    );
    const recorder = createAnalyticsRecorder({
      service: "api",
      now: () => test.clock.now() - MINUTE,
    });
    const c = client();
    const { router } = app(
      (id) => (id === c.id ? c : undefined),
      { "tok-1": { clientId: "acme-orders" } },
      { record: analyticsPartnerHook({ recorder }) },
    );
    /** Sends refused calls and stores what was counted. */
    const refuse = async (count: number) => {
      for (let i = 0; i < count; i++)
        await send(router, {
          headers: { authorization: "Bearer tok-1" },
          sign: false,
        });
      const rows = recorder
        .flush({ all: true })
        .map((row) => ({ ...row, at: test.clock.now() - MINUTE }));
      await test.store.addCounters!(rows);
    };
    await refuse(4);
    // The control: four are under the threshold.
    expect((await alerts.evaluate()).raised).toBe(0);
    await refuse(1);
    expect((await alerts.evaluate()).raised).toBe(1);
    const open = alerts.open();
    expect(open).toHaveLength(1);
    expect(open[0]!.key).toBe("rule:partners:acme-orders");
    await refuse(1);
    expect((await alerts.evaluate()).raised).toBe(0);
    expect(alerts.open()).toHaveLength(1);
  });
});

describe("a client in an alert", () => {
  it("a client-grouped threshold names the client; a client id with a control character is dropped (the control)", () => {
    const render = (client: string) =>
      renderMessage({
        type: "alert",
        alert: {
          kind: "rule:partners",
          key: `rule:partners:${client}`,
          severity: "warning",
          scope: "global",
          title: "Partner calls refused",
          at: NOW,
          facts: { value: 5, threshold: 5, windowMs: 600_000, client },
        },
      });
    expect(render("acme-orders").json).toMatchObject({
      facts: { client: "acme-orders" },
    });
    expect(
      (render("acme\norders").json as { facts: Record<string, unknown> }).facts
        .client,
    ).toBeUndefined();
  });
});
