/**
 * The CAPTCHA screens over the real app and a fake API: the policy
 * editor's CAPTCHA tab (the providers the agents report, the rules in
 * order with Edit, Remove and the arrows, the dialog's checks, the
 * inherited rules, the token settings, a save's issues, and what an
 * operator without `policy:draft` or `agents:read` sees and calls); the
 * service page's providers (their breakers across the agents); and the
 * analytics panel (checks by provider, reasons, the score histogram). Each
 * with its negative control.
 */
import type { MockHandler, MockReply } from "./mockApi";
import { describe, expect, it } from "bun:test";
import { fireEvent, LOADED, page, setupDom, waitFor, within } from "./dom";
import { draftBodies, editorApi } from "./policiesApi";
import { analyticsRoutes, defaultRoutes, problem, T0 } from "./mockApi";
import { renderApp } from "./renderApp";

setupDom();

/** One provider as an agent reports it. */
function provider(
  name: string,
  over: Partial<{
    kind: string;
    score: boolean;
    action: boolean;
    state: "up" | "down" | "trial";
    failures: number;
    downUntil: number | null;
    lastUnavailableAt: number | null;
    lastError: string;
  }> = {},
) {
  return {
    provider: name,
    kind: name,
    score: false,
    action: false,
    state: "up" as const,
    failures: 0,
    downUntil: null,
    lastUnavailableAt: null,
    ...over,
  };
}

/** An agent of `service` reporting `providers`. */
function agentWith(
  id: string,
  service: string,
  providers: ReturnType<typeof provider>[],
) {
  return {
    id,
    service,
    status: "ok",
    lastSeen: T0,
    revokedAt: null,
    reported: {
      agentVersion: "1",
      bundleVersion: 3,
      bundleKeyId: "sk",
      bundleExpired: false,
      banSeq: "0",
      banCount: 0,
      health: "ok",
      ...(providers.length === 0 ? {} : { captcha: { providers } }),
    },
  };
}

/** The agents most tests read: recaptcha (scores and actions), turnstile (actions) and pow. */
const AGENTS = {
  body: {
    items: [
      agentWith("a1", "checkout", [
        provider("recaptcha", { score: true, action: true }),
        provider("turnstile", { action: true }),
        provider("pow"),
      ]),
    ],
  },
};

/** A rule on the sign-up profile. */
const SIGNUP = { id: "signup", profile: "signup", provider: "turnstile" };

/** A rule after failed sign-ins. */
const LOGIN = {
  id: "login",
  profile: "login",
  provider: ["recaptcha", "pow"],
  minScore: 0.5,
  require: { afterFailures: 3, window: "15m", by: "address", for: "30m" },
  mode: "dryRun",
};

/** Opens the editor's CAPTCHA tab on `scope` over `routes`. */
async function openTab(
  scope: string,
  routes: Record<string, MockHandler | MockReply>,
) {
  const rendered = renderApp({
    path: `/policies?scope=${scope}&tab=captcha`,
    routes,
  });
  await page().findByTestId("tab-captcha", {}, LOADED);
  return rendered;
}

/** The text of each rule row, in order. */
const rowIds = () =>
  within(page().getByTestId("captcha-rules"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.querySelector("code")?.textContent);

/** Types `value` into the dialog's field `testId`. */
const type = (testId: string, value: string) =>
  fireEvent.change(page().getByTestId(testId), { target: { value } });

describe("the CAPTCHA tab", () => {
  it("lists the rules in order with what each covers, asks and its mode, and the providers the agents report", async () => {
    const fake = editorApi({ rest: { captcha: { rules: [SIGNUP, LOGIN] } } });
    await openTab("global", { ...fake.routes, "GET /agents": AGENTS });
    expect(rowIds()).toEqual(["signup", "login"]);
    const login = page().getByTestId("captcha-rule-login");
    expect(login.textContent).toContain("Routes marked login");
    expect(login.textContent).toContain(
      "After 3 failed sign-ins in 15m, for 30m",
    );
    expect(login.textContent).toContain("recaptcha, pow");
    expect(login.textContent).toContain("Dry run");
    expect(page().getByTestId("captcha-rule-signup").textContent).toContain(
      "Enforced",
    );
    const reported = await page().findByTestId(
      "captcha-provider-recaptcha",
      {},
      LOADED,
    );
    expect(reported.textContent).toContain("score and action");
    expect(page().getByTestId("captcha-provider-pow").textContent).toContain(
      "pass or fail",
    );
  });

  it("an empty scope says what a rule does and offers to add one", async () => {
    const fake = editorApi({ rest: {} });
    await openTab("global", { ...fake.routes, "GET /agents": AGENTS });
    expect(page().getByTestId("tab-captcha").textContent).toContain(
      "No CAPTCHA rule here",
    );
    page().getByTestId("captcha-rule-add");
  });

  it("adds a rule through the dialog: its checks first, then into the draft with the rest", async () => {
    const fake = editorApi({ rest: {} });
    const { api } = await openTab("global", {
      ...fake.routes,
      "GET /agents": AGENTS,
    });
    await page().findByTestId("captcha-provider-pow", {}, LOADED);
    fireEvent.click(page().getByTestId("captcha-rule-add"));
    const dialog = await page().findByRole("dialog", {}, LOADED);
    fireEvent.click(within(dialog).getByTestId("captcha-rule-apply"));
    within(dialog).getByTestId("captcha-rule-problems");
    expect(dialog.textContent).toContain(
      "Use 1 to 64 letters, digits, _, . and -, starting with a letter or digit.",
    );
    // The provider is chosen from what the services report.
    const select = within(dialog).getByTestId<HTMLSelectElement>(
      "captcha-rule-provider",
    );
    expect([...select.options].map((o) => o.value)).toEqual([
      "",
      "pow",
      "recaptcha",
      "turnstile",
    ]);
    type("captcha-rule-id", "signup-form");
    fireEvent.click(within(dialog).getByTestId("captcha-rule-use-when"));
    type("captcha-rule-profile", "signup");
    fireEvent.change(select, { target: { value: "recaptcha" } });
    type("captcha-rule-action", "signup");
    type("captcha-rule-min-score", "0.4");
    fireEvent.change(within(dialog).getByTestId("captcha-rule-require"), {
      target: { value: "afterFailures" },
    });
    type("captcha-rule-after-failures", "5");
    fireEvent.click(within(dialog).getByTestId("captcha-rule-apply"));
    await waitFor(() =>
      expect(
        page().queryByTestId("captcha-rule-form"),
        "the dialog",
      ).toBeNull(),
    );
    expect(rowIds()).toEqual(["signup-form"]);
    fireEvent.click(page().getByTestId("policy-save"));
    await waitFor(() => expect(draftBodies(api.calls)).toHaveLength(1));
    expect(draftBodies(api.calls)[0]).toMatchObject({
      captcha: {
        rules: [
          {
            id: "signup-form",
            profile: "signup",
            provider: "recaptcha",
            action: "signup",
            minScore: 0.4,
            require: {
              afterFailures: 5,
              window: "15m",
              by: "address",
              for: "15m",
            },
          },
        ],
      },
    });
  });

  it("checks a rule against what its provider's answers carry, and hides what they cannot", async () => {
    const fake = editorApi({ rest: { captcha: { rules: [SIGNUP] } } });
    await openTab("global", { ...fake.routes, "GET /agents": AGENTS });
    await page().findByTestId("captcha-provider-pow", {}, LOADED);
    fireEvent.click(page().getByTestId("captcha-rule-edit-signup"));
    const dialog = await page().findByRole("dialog", {}, LOADED);
    // Turnstile answers name an action but carry no score.
    within(dialog).getByTestId("captcha-rule-action");
    expect(
      within(dialog).queryByTestId("captcha-rule-min-score"),
      "the score field for turnstile",
    ).toBeNull();
    // Negative control: recaptcha shows it.
    fireEvent.change(within(dialog).getByTestId("captcha-rule-provider"), {
      target: { value: "recaptcha" },
    });
    within(dialog).getByTestId("captcha-rule-min-score");
    // An alternative no service reports.
    type("captcha-rule-alternatives", "hcaptcha");
    fireEvent.click(within(dialog).getByTestId("captcha-rule-apply"));
    expect(dialog.textContent).toContain(
      "No service reports hcaptcha; a service without it refuses the policy.",
    );
  });

  it("moves and removes a rule in the draft", async () => {
    const fake = editorApi({ rest: { captcha: { rules: [SIGNUP, LOGIN] } } });
    const { api } = await openTab("global", fake.routes);
    expect(
      page().getByTestId<HTMLButtonElement>("captcha-rule-up-signup").disabled,
    ).toBe(true);
    fireEvent.click(page().getByTestId("captcha-rule-up-login"));
    expect(rowIds()).toEqual(["login", "signup"]);
    fireEvent.click(page().getByTestId("captcha-rule-remove-signup"));
    expect(rowIds()).toEqual(["login"]);
    fireEvent.click(page().getByTestId("policy-save"));
    await waitFor(() => expect(draftBodies(api.calls)).toHaveLength(1));
    expect(
      (
        draftBodies(api.calls)[0] as { captcha: { rules: { id: string }[] } }
      ).captcha.rules.map((rule) => rule.id),
    ).toEqual(["login"]);
  });

  it("pages a long list", async () => {
    const rules = Array.from({ length: 12 }, (_, i) => ({
      ...SIGNUP,
      id: `rule-${String(i).padStart(2, "0")}`,
    }));
    const fake = editorApi({ rest: { captcha: { rules } } });
    await openTab("global", fake.routes);
    expect(rowIds()).toHaveLength(10);
    within(page().getByTestId("tab-captcha")).getByRole("navigation", {
      name: "CAPTCHA rule pages",
    });
  });

  it("writes the token settings, and keeps one that does not check out until it does", async () => {
    const fake = editorApi({ rest: { captcha: { rules: [SIGNUP] } } });
    const { api } = await openTab("global", fake.routes);
    type("captcha-token-header", "X Bad");
    expect(page().getByTestId("tab-captcha").textContent).toContain(
      "Use a lower-case header name of up to 64 characters.",
    );
    type("captcha-token-header", "x-turnstile");
    fireEvent.click(page().getByTestId("captcha-token-field"));
    fireEvent.click(page().getByTestId("policy-save"));
    await waitFor(() => expect(draftBodies(api.calls)).toHaveLength(1));
    expect(draftBodies(api.calls)[0]).toMatchObject({
      captcha: {
        rules: [SIGNUP],
        token: { header: "x-turnstile", field: false },
      },
    });
  });

  it("shows a save's issues on their rule", async () => {
    const fake = editorApi({ rest: { captcha: { rules: [SIGNUP] } } });
    await openTab("global", {
      ...fake.routes,
      "PUT /policies/:scope/draft": problem(422, "invalid_policy", {
        issues: [
          {
            path: ["captcha", "rules", 0, "provider"],
            message: "names a provider no service registers",
          },
        ],
      }),
    });
    fireEvent.click(page().getByTestId("captcha-rule-up-signup"));
    type("captcha-token-header", "x-token");
    fireEvent.click(page().getByTestId("policy-save"));
    const issues = await page().findByTestId(
      "captcha-rule-issues-signup",
      {},
      LOADED,
    );
    expect(issues.textContent).toContain(
      "names a provider no service registers",
    );
  });

  it("a service's tab lists the rules it inherits, with their scope and lock, and offers no lock of its own", async () => {
    const fake = editorApi({
      rest: {},
      effective: {
        body: {
          service: "checkout",
          policyVersions: [],
          policy: { captcha: { rules: [{ ...LOGIN, locked: true }] } },
          origins: { "captcha.rules[id=login]": "global" },
          locked: { "captcha.rules[id=login]": "global" },
        },
      },
    });
    await openTab("service:checkout", fake.routes);
    const inherited = page().getByTestId("captcha-rules-inherited");
    expect(inherited.textContent).toContain("login");
    expect(inherited.textContent).toContain("Global");
    expect(inherited.textContent).toContain("Locked");
    fireEvent.click(page().getByTestId("captcha-rule-add"));
    const dialog = await page().findByRole("dialog", {}, LOADED);
    expect(
      within(dialog).queryByTestId("captcha-rule-locked"),
      "the lock",
    ).toBeNull();
  });

  it("without agents:read: no providers list, /agents never called, the provider typed", async () => {
    const fake = editorApi({ rest: { captcha: { rules: [SIGNUP] } } });
    const { api } = await openTab("global", {
      ...fake.routes,
      "GET /agents": AGENTS,
      "GET /meta/permissions": defaultRoutes({
        permissions: {
          global: { "policy:read": true, "policy:draft": true },
        },
      })["GET /meta/permissions"],
    });
    expect(
      page().queryByTestId("captcha-providers"),
      "the providers list",
    ).toBeNull();
    fireEvent.click(page().getByTestId("captcha-rule-edit-signup"));
    const dialog = await page().findByRole("dialog", {}, LOADED);
    expect(within(dialog).getByTestId("captcha-rule-provider").tagName).toBe(
      "INPUT",
    );
    expect(api.calls.filter((call) => call.path === "/agents")).toEqual([]);
  });

  it("without policy:draft: no Add, Edit, Remove or arrows, and the token settings are read only", async () => {
    const fake = editorApi({ rest: { captcha: { rules: [SIGNUP] } } });
    await openTab("global", {
      ...fake.routes,
      "GET /meta/permissions": defaultRoutes({
        permissions: { global: { "policy:read": true } },
      })["GET /meta/permissions"],
    });
    for (const id of [
      "captcha-rule-add",
      "captcha-rule-edit-signup",
      "captcha-rule-remove-signup",
      "captcha-rule-up-signup",
    ])
      expect(page().queryByTestId(id), id).toBeNull();
    expect(
      page().getByTestId<HTMLInputElement>("captcha-token-header").disabled,
    ).toBe(true);
  });
});

describe("the service page's CAPTCHA providers", () => {
  /** The service page of `checkout` over `agents`. */
  function openService(agents: MockReply, extra = {}) {
    return renderApp({
      path: "/services/checkout?scope=global",
      routes: {
        "GET /services/:id": {
          body: {
            id: "checkout",
            name: "Checkout",
            environment: null,
            hosts: [],
            groups: [],
            revision: 1,
            createdAt: T0,
            updatedAt: T0,
          },
        },
        "GET /groups": { body: { items: [] } },
        "GET /agents": agents,
        ...extra,
      },
    });
  }

  it("shows each provider's breaker across the service's agents, its failures and its last error", async () => {
    openService({
      body: {
        items: [
          agentWith("a1", "checkout", [
            provider("turnstile", {
              state: "down",
              failures: 5,
              downUntil: T0 + 60_000,
              lastUnavailableAt: T0,
              lastError: "timeout-or-duplicate",
            }),
            provider("pow"),
          ]),
          agentWith("a2", "checkout", [provider("turnstile")]),
          // Another service's agent is not counted.
          agentWith("a3", "ledger", [provider("hcaptcha")]),
        ],
      },
    });
    const table = await page().findByTestId(
      "service-captcha-table",
      {},
      LOADED,
    );
    expect(
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.querySelector("code")?.textContent),
    ).toEqual(["pow", "turnstile"]);
    const turnstile = page().getByTestId("service-captcha-turnstile");
    expect(turnstile.textContent).toContain("Down");
    expect(
      page().getByTestId("service-captcha-mixed-turnstile").textContent,
    ).toBe("1 down, 0 trying again, 1 up");
    expect(
      page().getByTestId("service-captcha-error-turnstile").textContent,
    ).toContain("timeout-or-duplicate");
    expect(page().getByTestId("service-captcha-pow").textContent).toContain(
      "Up",
    );
    expect(
      page().queryByTestId("service-captcha-mixed-pow"),
      "pow's mixed states",
    ).toBeNull();
  });

  it("says when no agent reports a provider", async () => {
    openService({ body: { items: [agentWith("a1", "checkout", [])] } });
    await page().findByTestId("service-captcha-none", {}, LOADED);
  });

  it("offers to try again when the agents cannot be read", async () => {
    openService(problem(500, "internal"));
    const card = await page().findByTestId("service-captcha", {}, LOADED);
    await waitFor(() =>
      expect(card.textContent).toContain("The providers could not be read"),
    );
  });

  it("without agents:read the card is absent and /agents never called", async () => {
    const { api } = openService(AGENTS, {
      "GET /meta/permissions": defaultRoutes({
        permissions: {
          global: { "services:read": true, "groups:read": true },
        },
      })["GET /meta/permissions"],
    });
    await page().findByTestId("service-name", {}, LOADED);
    expect(page().queryByTestId("service-captcha"), "the card").toBeNull();
    expect(api.calls.filter((call) => call.path === "/agents")).toEqual([]);
  });
});

describe("the CAPTCHA analytics panel", () => {
  it("charts the checks by provider, the reasons, and a histogram of scores per action", async () => {
    renderApp({
      routes: analyticsRoutes({
        series: {
          captcha: [
            {
              at: T0,
              dims: { provider: "recaptcha", outcome: "passed" },
              value: 40,
            },
            {
              at: T0,
              dims: { provider: "recaptcha", outcome: "failed" },
              value: 6,
            },
            {
              at: T0,
              dims: { provider: "turnstile", outcome: "unavailable" },
              value: 2,
            },
          ],
          "captcha.reason": [
            {
              at: T0,
              dims: { provider: "recaptcha", reason: "score" },
              value: 5,
            },
            {
              at: T0,
              dims: { provider: "turnstile", reason: "unavailable" },
              value: 2,
            },
          ],
          "captcha.score": [
            {
              at: T0,
              dims: { provider: "recaptcha", action: "signup", le: "0.3" },
              value: 5,
            },
            {
              at: T0,
              dims: { provider: "recaptcha", action: "signup", le: "0.9" },
              value: 41,
            },
          ],
        },
      }),
    });
    const panel = await page().findByTestId("panel-captcha", {}, LOADED);
    await waitFor(() =>
      within(panel).getByTestId("captcha-scores-recaptcha-signup"),
    );
    expect(within(panel).getByTestId("captcha-outcomes").textContent).toContain(
      "recaptcha: 40 passed, 6 failed, 0 unavailable, 0 escalated",
    );
    expect(within(panel).getByTestId("captcha-reasons").textContent).toContain(
      "recaptcha: score 5",
    );
    const histogram = within(panel).getByTestId(
      "captcha-scores-recaptcha-signup",
    );
    expect(histogram.textContent).toContain("up to 0.3: 5; up to 0.9: 41");
    // The table view holds every bucket.
    fireEvent.click(within(histogram).getByRole("button", { name: "Table" }));
    expect(within(histogram).getAllByRole("row")).toHaveLength(11);
  });

  it("says what is missing when nothing was checked", async () => {
    renderApp({ routes: analyticsRoutes({ series: {} }) });
    const panel = await page().findByTestId("panel-captcha", {}, LOADED);
    await waitFor(() =>
      expect(panel.textContent).toContain(
        "No CAPTCHA was checked in this range.",
      ),
    );
    expect(panel.textContent).toContain(
      "No provider answered with a score in this range.",
    );
  });
});
