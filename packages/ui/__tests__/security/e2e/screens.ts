/**
 * The security UI's screens for the e2e checks that visit every one
 * (`a11y.e2e.test.ts`, `responsive.e2e.test.ts`): the list, the seed that
 * gives each something to show (services, a group, a published policy and
 * a draft, a ban, an approval, an agent, a partner client and the gateway
 * settings, an alert rule and channel, an event), and how a screen is opened and left to settle.
 */
import type { Host } from "./harness";
import { ok } from "./harness";

/** Every screen, by path (`:ban`, `:approval`, `:rule` and `:channel` filled in once seeded). */
export const SCREENS = [
  "/",
  "/services",
  "/services/new",
  // A service's page, with the CAPTCHA providers its agents report.
  "/services/checkout",
  "/groups",
  "/policies?scope=global",
  "/policies?scope=global&tab=captcha",
  "/policies/versions?scope=global",
  "/rules?scope=global",
  "/rules/new?scope=global",
  "/rules/test?scope=service%3Acheckout",
  "/lists?scope=global",
  "/lists/new?scope=global",
  "/bans",
  "/bans/new",
  "/bans/:ban",
  "/bans/auto",
  "/events",
  "/audit",
  "/audit/1",
  "/approvals",
  "/approvals/:approval",
  "/agents",
  "/agents/new",
  "/agents/checkout-1",
  "/partners",
  "/partners/new",
  "/partners/clients/acme-orders",
  "/partners/clients/acme-orders/edit",
  "/partners/settings",
  "/partners/signature-base",
  "/alerts",
  "/alerts/rules",
  "/alerts/rules/:rule",
  "/alerts/channels",
  "/alerts/channels/:channel",
  "/alerts/deliveries",
  "/alerts/dead-letters",
  "/api",
  // The step-up page (#937): no frame, over the harness's fake handler.
  "/step-up",
] as const;

/**
 * The screens served without the app's frame (no nav, no banner): the
 * step-up page, a popup of its own. The a11y check asks them for one `main`
 * and one `h1`, not for the frame's landmarks.
 */
export const FRAMELESS: readonly string[] = ["/step-up"];

/** The seeded ids a screen's path names (`:ban`, `:approval`, `:rule`, `:channel`). */
export type ScreenIds = Record<string, string>;

/** Seeds `host` with a little of everything; returns the ids the paths name. */
export async function seedScreens(host: Host): Promise<ScreenIds> {
  const ids: ScreenIds = {};
  const { call } = host;
  ok(
    await call("POST", "/groups", { id: "payments", name: "Payments" }),
    "seed 1",
  );
  ok(
    await call(
      "POST",
      "/services",
      {
        id: "checkout",
        name: "Checkout",
        groups: ["payments"],
      },
      "alice",
      true,
    ),
    "seed 2",
  );
  ok(
    await call("PUT", "/policies/global/draft", {
      policy: {
        lists: [{ ip: "198.51.100.0/24", action: "block", reason: "scanners" }],
        requestRules: {
          rules: [
            {
              id: "no-admin",
              when: { path: { prefix: "/admin" } },
              action: "block",
              mode: "dryRun",
            },
          ],
        },
        captcha: {
          rules: [
            {
              id: "signup",
              profile: "signup",
              provider: "turnstile",
              require: {
                afterFailures: 3,
                window: "15m",
                by: "address",
                for: "30m",
              },
            },
          ],
        },
      },
      revision: null,
    }),
    "seed 3",
  );
  ok(
    await call(
      "POST",
      "/policies/global/publish",
      { expectedHead: null },
      "alice",
      true,
    ),
    "seed 4",
  );
  // A dangerous change waits for the other operator: an approval.
  const head = ok(await call("GET", "/policies/global"), "seed 5").body.head.id;
  ok(
    await call("PUT", "/policies/global/draft", {
      policy: {
        lists: [{ ip: "203.0.113.0/24", action: "allow", reason: "partner" }],
      },
      revision: null,
    }),
    "seed 6",
  );
  const opened = ok(
    await call(
      "POST",
      "/policies/global/publish",
      { expectedHead: head },
      "alice",
      true,
    ),
    "seed 7",
  );
  ids.approval = opened.body.id;
  const ban = ok(
    await call("POST", "/bans", {
      ip: "192.0.2.44",
      reason: "credential stuffing",
    }),
    "seed 8",
  );
  ids.ban = ban.body.ban?.id ?? ban.body.id;
  ok(
    await call(
      "POST",
      "/agents",
      { id: "checkout-1", service: "checkout" },
      "alice",
      true,
    ),
    "seed 9",
  );
  const channel = ok(
    await call(
      "POST",
      "/alerts/channels",
      {
        id: "ops",
        name: "Ops",
        type: "webhook",
        url: `${host.origin}/hook`,
      },
      "alice",
      true,
    ),
    "seed 10",
  );
  ids.channel = channel.body.channel.id;
  ok(
    await call("PUT", "/alerts/rules/storm", {
      title: "Ban storm",
      scope: "global",
      severity: "warning",
      condition: { type: "banStorm", windowMs: 600_000, value: 50 },
      channels: ["ops"],
      revision: null,
    }),
    "seed 11",
  );
  ids.rule = "storm";
  ok(
    await call(
      "PUT",
      "/partners/settings",
      {
        settings: { publicOrigin: "https://api.example.com" },
        revision: null,
        reason: "seed",
      },
      "alice",
      true,
    ),
    "seed 12",
  );
  ok(
    await call(
      "PUT",
      "/partners/clients/acme-orders",
      {
        client: {
          partner: "Acme Ltd",
          active: true,
          clientAuth: { method: "client_secret" },
          requestSigning: { alg: "hmac-sha256", components: ["@authority"] },
          tokenBinding: { mode: "dpop" },
          ipAllowlist: ["203.0.113.0/24"],
        },
        revision: null,
        reason: "seed",
      },
      "alice",
      true,
    ),
    "seed 13",
  );
  await host.api.plane.store.appendEvents!("seed", [
    {
      id: "ev1",
      at: Date.now() - 60_000,
      service: "checkout",
      action: "block",
      route: "GET /admin",
      subjects: { ip: "192.0.2.44" },
      sample: {
        method: "GET",
        path: "/admin",
        headers: { "user-agent": "curl" },
      },
    },
  ]);
  for (const [key, value] of Object.entries(ids)) {
    if (typeof value !== "string" || value === "")
      throw new Error(`no seeded ${key}`);
  }
  return ids;
}

/** A screen's path with the seeded ids. */
export function screenPath(screen: string, ids: ScreenIds): string {
  return screen.replace(
    /:(ban|approval|rule|channel)\b/,
    (_, key: string) => ids[key],
  );
}

/** Opens `path` and waits for its heading, then for its reads to settle. */
export async function showScreen(host: Host, path: string): Promise<void> {
  await host.open(path, "main h1");
  await host.evaluate(`new Promise((resolve) => {
    const deadline = Date.now() + 5000;
    const check = () => {
      if (!document.querySelector("main .spinner, main [aria-busy=true]") || Date.now() > deadline) return resolve(true);
      setTimeout(check, 50);
    };
    setTimeout(check, 150);
  })`);
}
