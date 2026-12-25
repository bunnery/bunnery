/**
 * The security demo (PR-X2, `security.ts`): mounted on an adapter bound to
 * port 0, its seed published (policies at every scope, alert rules, agents,
 * one change waiting for approval), its attacker loop sending every kind of
 * traffic and the control plane seeing what that does (refused events,
 * automatic bans the agents report, an alert firing, a crawler conflict in
 * a heartbeat), and its stop leaving nothing running.
 *
 * Closed by default: its operators are the playground's better-auth users,
 * signed in with a password and a TOTP code, and a guarded change needs a
 * session made within `STEP_UP_MAX_AGE` with both factors
 * (`sessionFactors()` records them); an older one, or one missing the code,
 * is asked to step up at the UI's own step-up page, whose calls to
 * @bunnery/auth's `stepUpHandler` make a new one. Negative controls: signed
 * out, every surface refuses; the viewer reads and changes nothing; the
 * aged session is revoked once the step-up made a new one; the same fresh
 * session passes once both factors are on it.
 *
 * ```bash
 * cd playground && bun test security.test.ts
 * ```
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { PlaygroundAuth } from "./auth";
import type { SecurityDemo } from "./security";
import {
  createPlaygroundAuth,
  INTERNAL_OPERATORS,
  OPERATOR_PASSWORD,
  OPERATORS,
} from "./auth";
import { mountSignIn, SIGN_IN_PATH } from "./sign-in";
import { totpCode } from "./totp";
import {
  IDLE_POLICY,
  LOOP_KINDS,
  mountSecurityDemo,
  SECURITY_API_BASE,
  SECURITY_DEMO_BASE,
  SECURITY_UI_BASE,
} from "./security";

/** A fresh data directory under the playground's ignored `.data/`. */
function dataDir(): string {
  const parent = join(import.meta.dir, ".data");
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, "security-test-"));
}

/** The origin better-auth trusts; requests go through the adapter's `fetch()` with it. */
const ORIGIN = "http://localhost:4000";

let app: BunHttpAdapter;
let demo: SecurityDemo;
let origin: string;
let playgroundAuth: PlaygroundAuth;
/** The admin's session cookie, signed in with a password and a code. */
let admin: string;
/** The viewer's session cookie. */
let viewer: string;

/** The `Cookie` header a browser sends back after `response`, merged over `cookie`. */
function cookieAfter(response: Response, cookie = ""): string {
  const jar = new Map(
    cookie
      .split("; ")
      .filter(Boolean)
      .map((pair) => [pair.split("=")[0], pair] as const),
  );
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(";")[0];
    const name = pair.split("=")[0];
    if (/max-age=0/i.test(line) || pair.endsWith("=")) jar.delete(name);
    else jar.set(name, pair);
  }
  return [...jar.values()].join("; ");
}

/** Posts a sign-in page form (`submit` or `totp`) with `cookie`. */
function form(
  action: "submit" | "totp",
  query: string,
  fields: Record<string, string>,
  cookie = "",
) {
  return app.fetch(`${ORIGIN}${SIGN_IN_PATH}/${action}?${query}`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      cookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(fields).toString(),
  });
}

/** Signs `email` in through the sign-in page (password, then code): the last answer and the cookie. */
async function signIn(email: string, query = "returnTo=%2Fsecurity") {
  const first = await form("submit", query, {
    email,
    password: OPERATOR_PASSWORD,
  });
  expect(first.status).toBe(200);
  const half = cookieAfter(first);
  const second = await form(
    "totp",
    query,
    { code: totpCode(playgroundAuth.totpUri(email)) },
    half,
  );
  return { response: second, cookie: cookieAfter(second, half) };
}

/** A call to the control plane as `cookie` (none: signed out). */
async function call(
  method: string,
  path: string,
  cookie?: string,
  body?: unknown,
) {
  const response = await app.fetch(`${ORIGIN}${SECURITY_API_BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      ...(cookie === undefined ? {} : { cookie }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

/** A read of the control plane, as the admin. */
async function read(path: string): Promise<Record<string, unknown>> {
  const answer = await call("GET", path, admin);
  expect(answer.status).toBe(200);
  return answer.body;
}

/** Makes every session of `email` `minutes` older, as if signed in that long ago. */
async function age(email: string, minutes: number): Promise<void> {
  const context = await playgroundAuth.auth.$context;
  const userId = playgroundAuth.userId(email);
  for (const session of await context.internalAdapter.listSessions(userId)) {
    await context.internalAdapter.updateSession(session.token, {
      createdAt: new Date(session.createdAt.getTime() - minutes * 60_000),
    });
  }
}

/** The admin's newest session's token and the factors recorded on it. */
async function newestSession(
  email: string,
): Promise<{ token: string; factors: unknown }> {
  const context = await playgroundAuth.auth.$context;
  const sessions = await context.internalAdapter.listSessions(
    playgroundAuth.userId(email),
  );
  const newest = sessions.toSorted(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  )[0];
  if (newest === undefined) throw new Error(`${email} has no session`);
  return {
    token: newest.token,
    factors: (newest as Record<string, unknown>).authFactors,
  };
}

/** Waits until `check` holds, at most `ms`. */
async function until(
  check: () => Promise<boolean>,
  ms: number,
): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

beforeAll(async () => {
  playgroundAuth = createPlaygroundAuth({ origin: ORIGIN });
  await playgroundAuth.seed();
  app = new BunHttpAdapter(0, { logger: () => {} });
  demo = await mountSecurityDemo(app, {
    intervalMs: 0,
    dataDir: dataDir(),
    auth: playgroundAuth,
  });
  playgroundAuth.mount(app);
  mountSignIn(app, SECURITY_UI_BASE, playgroundAuth);
  const server = await app.listen(0, "127.0.0.1");
  origin = `http://127.0.0.1:${server.port}`;
  admin = (await signIn(OPERATORS[0].email)).cookie;
  viewer = (await signIn(OPERATORS[1].email)).cookie;
  // Thirty ticks: every cadence of the loop comes round at least once.
  for (let i = 0; i < 30; i++) await demo.tick();
}, 120_000);

afterAll(async () => {
  await demo?.stop();
  await app?.close();
  await playgroundAuth?.stop();
});

describe("the security demo", () => {
  it("listens on port 0 and serves the UI and its own page to an operator", async () => {
    expect(Number(new URL(origin).port)).toBeGreaterThan(0);
    const headers = { cookie: admin };
    expect(
      (await fetch(`${origin}${SECURITY_UI_BASE}`, { headers })).status,
    ).toBe(200);
    const status = (await (
      await fetch(`${origin}${SECURITY_DEMO_BASE}/status`, { headers })
    ).json()) as {
      tick: number;
    };
    // Thirty in beforeAll; other tests tick too, and may run first under
    // --randomize.
    expect(status.tick).toBeGreaterThanOrEqual(30);
  });

  it("seeds the services, their agents, policies at every scope and alert rules", async () => {
    const services = (await read("/services")).items as { id: string }[];
    expect(services.map((s) => s.id).sort()).toEqual([
      "accounts",
      "partner-api",
      "shop",
    ]);
    const agents = (await read("/agents")).items as { id: string }[];
    expect(agents.map((a) => a.id).sort()).toEqual([
      "accounts-1",
      "partner-api-1",
      "shop-1",
      "shop-2",
    ]);
    for (const scope of [
      "global",
      "group:storefront",
      "service:accounts",
      "service:partner-api",
    ]) {
      expect((await read(`/policies/${scope}`)).head).not.toBe(null);
    }
    // Four of the demo's own and the two partner presets.
    expect(((await read("/alerts/rules")).items as unknown[]).length).toBe(6);
  });

  it("leaves one dangerous change waiting for the browser's operator to approve", async () => {
    const approvals = (await read("/approvals")).items as {
      status: string;
      author: string;
    }[];
    // The seed's: the step-up tests open approvals of their own, by the
    // admin, and may run first under --randomize.
    const pending = approvals.filter(
      (a) =>
        a.status === "pending" &&
        a.author !== playgroundAuth.userId(OPERATORS[0].email),
    );
    expect(pending).toHaveLength(1);
    expect(pending[0]?.author).toBe(
      playgroundAuth.userId(INTERNAL_OPERATORS["security-reviewer"]),
    );
  });

  it("sends every kind of traffic, and the engines refuse the attacks", () => {
    const figures = demo.figures();
    for (const kind of LOOP_KINDS)
      expect(figures[kind].runs).toBeGreaterThan(0);
    for (const kind of [
      "path-scan",
      "spoofed-crawler",
      "ipv6-rotation",
      "list-hits",
      "credential-stuffing",
      "api-key-abuse",
      "canary",
      "captcha-sign-in",
      "partner",
    ] as const) {
      expect(figures[kind].refused).toBeGreaterThan(0);
    }
    // The person who solved the sign-in CAPTCHA got in, each time.
    expect(demo.captchaPasses()).toBe(figures["captcha-sign-in"].runs);
    // Normal users are never refused.
    expect(figures.normal.refused).toBe(0);
  });

  it("the control plane sees it: refused events, a dry-run hit, automatic bans, a crawler conflict", async () => {
    const shown = await until(async () => {
      const events = (await read("/analytics/events?scope=global&limit=200"))
        .items as {
        action: string;
      }[];
      return events.some((e) => e.action === "block" || e.action === "ban");
    }, 15_000);
    expect(shown).toBe(true);
    const banned = await until(async () => {
      const bans = (await read("/bans?scope=global&source=auto&limit=50"))
        .items as unknown[];
      return bans.length > 0;
    }, 15_000);
    expect(banned).toBe(true);
    // The heartbeats carry the conflict the seed's scraper range makes.
    for (let i = 0; i < 3; i++) await demo.tick();
    const conflict = await until(async () => {
      const agents = (await read("/agents")).items as {
        reported: { crawlers?: { conflicts: { crawler: string }[] } } | null;
      }[];
      return agents.some((a) =>
        (a.reported?.crawlers?.conflicts ?? []).some(
          (c) => c.crawler === "google",
        ),
      );
    }, 20_000);
    expect(conflict).toBe(true);
  }, 60_000);

  it("the partner: its client and settings in the control plane, its calls counted under its key", async () => {
    expect((await read("/meta")).partners).toBe(true);
    expect((await read("/partners/settings")).publicOrigin).toBe(
      "https://partner-api.playground.test",
    );
    // Its signed calls pass: more were sent than refused.
    const figures = demo.figures().partner;
    expect(figures.requests).toBeGreaterThan(figures.refused * 2);
    // The agent reports the counters; the key's "last used" follows.
    const used = await until(async () => {
      await demo.tick();
      const client = await read("/partners/clients/acme-orders");
      const signing = client.requestSigning as {
        keys?: { keyId: string; lastUsedAt?: number | null }[];
      };
      return (signing.keys ?? []).some(
        (key) =>
          key.keyId === "acme-2026" && typeof key.lastUsedAt === "number",
      );
    }, 30_000);
    expect(used).toBe(true);
  }, 45_000);

  it("an alert fires and its email is kept", async () => {
    await demo.api.alerts!.evaluate();
    const sent = await until(async () => {
      await demo.api.alerts!.flush();
      return demo.emails().length > 0;
    }, 20_000);
    expect(sent).toBe(true);
  }, 30_000);
});

describe("closed by default", () => {
  it("turns the idle timeout on, short enough to watch: two minutes, warned 30 s before, then locked", async () => {
    expect((await read("/meta")).sessions).toBe(true);
    expect(await read("/session-policy")).toMatchObject({
      policy: IDLE_POLICY,
      revision: 1,
      maxIdle: null,
    });
    expect(IDLE_POLICY).toMatchObject({
      timeout: "2m",
      warnBefore: "30s",
      onExpire: "lock",
    });
    // What the UI reads: the length, what is left, when to warn.
    const { idle } = (await read("/session")) as {
      idle: Record<string, unknown>;
    };
    expect(idle).toMatchObject({
      state: "active",
      timeoutMs: 120_000,
      warnBeforeMs: 30_000,
      onExpire: "lock",
      unlockWith: "password",
    });
    expect(idle.remainingMs as number).toBeLessThanOrEqual(120_000);
  });

  it("signed out: the API is a 401, the UI and the demo's page send you to sign in", async () => {
    expect((await call("GET", "/meta")).status).toBe(401);
    const ui = await app.fetch(`${ORIGIN}${SECURITY_UI_BASE}`, {
      headers: { accept: "text/html" },
    });
    expect(ui.status).toBe(303);
    expect(ui.headers.get("location")).toStartWith(`${SIGN_IN_PATH}?`);
    const page = await app.fetch(`${ORIGIN}${SECURITY_DEMO_BASE}`);
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toStartWith(`${SIGN_IN_PATH}?`);
    expect(
      (await app.fetch(`${ORIGIN}${SECURITY_DEMO_BASE}/status`)).status,
    ).toBe(401);
  });

  it("the viewer reads every screen and changes nothing", async () => {
    expect((await call("GET", "/policies/global", viewer)).status).toBe(200);
    expect((await call("GET", "/approvals", viewer)).status).toBe(200);
    const me = (await call("GET", "/operators/me", viewer)).body as {
      roles: { role: string; scope: string }[];
    };
    expect(me.roles).toContainEqual(
      expect.objectContaining({ role: "viewer", scope: "global" }),
    );
    expect(me.roles.every((binding) => binding.role === "viewer")).toBe(true);
    const group = await call("POST", "/groups", viewer, {
      id: "viewer-group",
      name: "Viewer's group",
    });
    expect(group.status).toBe(403);
  });

  it("a user with no operator role is a 403", async () => {
    const response = await app.fetch(`${ORIGIN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        email: "stranger@example.test",
        password: OPERATOR_PASSWORD,
        name: "Stranger",
      }),
    });
    expect((await call("GET", "/meta", cookieAfter(response))).status).toBe(
      200,
    );
    expect(
      (await call("GET", "/policies/global", cookieAfter(response))).status,
    ).toBe(403);
  });
});

/** Where `security.ts` mounts @bunnery/auth's `stepUpHandler` (its default). */
const STEP_UP_ROUTES = "/api/auth-step-up";

/** What a role binding past the step-up answers: an approval opened. */
const PASSED = 202;

describe("step-up", () => {
  /**
   * A guarded change: binding the viewer a role on a group. Under the
   * demo's two-person approvals a binding that passes the step-up opens an
   * approval for a second operator (`202`, @bunnery/security #932); one that
   * does not is a `401`.
   */
  const bind = (cookie: string) =>
    call("POST", "/role-bindings", cookie, {
      operator: playgroundAuth.userId(OPERATORS[1].email),
      role: "viewer",
      scope: "group:storefront",
    });

  it("a fresh session makes a guarded change; an aged one is asked to step up", async () => {
    const fresh = (await signIn(OPERATORS[0].email)).cookie;
    expect((await bind(fresh)).status).toBe(PASSED);
    await age(OPERATORS[0].email, 6);
    const stale = await bind(fresh);
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe("step_up_required");
    // The challenge is the UI's own step-up page.
    expect(stale.body.stepUpUrl).toBe(`${SECURITY_UI_BASE}/step-up`);
    // The aged session still reads: step-up guards changes, not the screens.
    expect((await call("GET", "/policies/global", fresh)).status).toBe(200);
  });

  it("a session records its password and its code; a fresh one missing the code is asked to step up", async () => {
    const fresh = (await signIn(OPERATORS[0].email)).cookie;
    const made = await newestSession(OPERATORS[0].email);
    expect(made.factors).toEqual(["password", "totp"]);
    const context = await playgroundAuth.auth.$context;
    await context.internalAdapter.updateSession(made.token, {
      authFactors: ["password"],
    });
    const refused = await bind(fresh);
    expect([refused.status, refused.body.code]).toEqual([
      401,
      "step_up_required",
    ]);
    // Negative control: the same fresh session with both factors passes.
    await context.internalAdapter.updateSession(made.token, {
      authFactors: ["password", "totp"],
    });
    expect((await bind(fresh)).status).toBe(PASSED);
  });

  it("the internal operators' sessions carry both factors too", async () => {
    await playgroundAuth.internalHeaders("security-seed");
    expect(
      (await newestSession(INTERNAL_OPERATORS["security-seed"])).factors,
    ).toEqual(["password", "totp"]);
  });

  it("the UI's step-up page, over stepUpHandler, makes a new session that passes; the old one is revoked", async () => {
    const old = (await signIn(OPERATORS[0].email)).cookie;
    await age(OPERATORS[0].email, 6);
    expect((await bind(old)).status).toBe(401);
    // The page is the UI's, and its configuration names the handler.
    const page = await app.fetch(`${ORIGIN}${SECURITY_UI_BASE}/step-up`, {
      headers: { cookie: old },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(
      `"stepUp":{"endpoint":"${STEP_UP_ROUTES}","page":"${SECURITY_UI_BASE}/step-up"}`,
    );
    /** A call to the handler, as the page makes it. */
    const post = (path: string, body: unknown, cookie: string) =>
      app.fetch(`${ORIGIN}${STEP_UP_ROUTES}${path}`, {
        method: "POST",
        headers: { origin: ORIGIN, cookie, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const password = await post(
      "/password",
      { password: OPERATOR_PASSWORD },
      old,
    );
    expect(password.status).toBe(200);
    expect(await password.json()).toEqual({ next: "totp", methods: ["totp"] });
    // Halfway, the tab still reads on its old session.
    const half = cookieAfter(password, old);
    expect((await call("GET", "/policies/global", half)).status).toBe(200);
    const code = await post(
      "/totp",
      { code: totpCode(playgroundAuth.totpUri(OPERATORS[0].email)) },
      half,
    );
    expect(code.status).toBe(200);
    expect((await bind(cookieAfter(code, half))).status).toBe(PASSED);
    // Negative control: the old session is gone, not merely too old.
    expect((await call("GET", "/policies/global", old)).status).toBe(401);
  });
});

describe("stopping", () => {
  it("stops cleanly: no timer or socket keeps the process alive", async () => {
    const local = new BunHttpAdapter(0, { logger: () => {} });
    const second = await mountSecurityDemo(local, {
      intervalMs: 50,
      dataDir: dataDir(),
      auth: playgroundAuth,
    });
    second.start();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await second.stop();
    const ticks = second.figures().normal.runs;
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Nothing ticked after the stop.
    expect(second.figures().normal.runs).toBe(ticks);
    await local.close();
  }, 30_000);
});
