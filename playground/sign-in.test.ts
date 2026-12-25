/**
 * The playground's sign-in and authorization on better-auth (`auth.ts`,
 * `sign-in.ts`), wired as `index.ts` wires them: a real `createJobsApi` and
 * `jobsUi()` behind the session authorizers, the sign-in page, and the summon
 * board's loopback read with the internal operator's credential.
 *
 * The seeded operators have TOTP on (better-auth's `twoFactor`): the
 * password form answers the code form, and the code, computed from the
 * operator's `otpauth://` URI as an authenticator app would, makes the
 * session.
 *
 * Negative controls: signed out, the API answers 401 and the UI's page a 303
 * to the sign-in page; the password alone makes no session, and a wrong code
 * is a 401 with none; the viewer gets 403 on a write the admin may make; a
 * signed-out session's cookie is refused; and the summon board without the
 * internal credential fails with the API's 401.
 *
 * The security UI's step-up is not this page's: `step-up.e2e.test.ts` and
 * `security.test.ts` cover it, over @bunnery/auth's `stepUpHandler`.
 */
import type { Server } from "bun";
import type { JobsApiAction } from "@bunnery/jobs";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import {
  BunJobs,
  createJobsApi,
  JOBS_API_ACTIONS,
  JOBS_API_MUTATIONS,
  MemoryDriver,
} from "@bunnery/jobs";
import type { AuthUi } from "@bunnery/ui/auth";
import type { AuthUiConfig } from "@bunnery/ui/auth/browser";
import { safeReturnTo } from "@bunnery/ui/auth/browser";
import { jobsUi } from "@bunnery/ui/jobs";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { PlaygroundAuth } from "./auth";
import {
  AUTH_BASE,
  createPlaygroundAuth,
  INTERNAL_OPERATOR,
  INTERNAL_OPERATORS,
  OPERATOR_PASSWORD,
  OPERATORS,
  VIEWER_ACTIONS,
} from "./auth";
import { UnitBoard } from "./compute/units";
import {
  AUTH_UI_BASE,
  mountSignIn,
  playgroundUnauthorized,
  SIGN_IN_PATH,
  SIGN_OUT_PATH,
} from "./sign-in";
import { totpCode } from "./totp";

const ORIGIN = "http://localhost:4000";
/** A write's headers: the API's CSRF header and a JSON body. */
const WRITE = { "x-bun-jobs-csrf": "1", "content-type": "application/json" };

let app: BunHttpAdapter;
let server: Server<unknown>;
let jobs: BunJobs;
let api: ReturnType<typeof createJobsApi>;
let playgroundAuth: PlaygroundAuth;
let signInUi: AuthUi;

beforeAll(async () => {
  playgroundAuth = createPlaygroundAuth({ origin: ORIGIN });
  await playgroundAuth.seed();
  jobs = new BunJobs({
    namespace: `sign-in-${crypto.randomUUID().slice(0, 8)}`,
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  await jobs.queue<{ to: string }>("mail").add("welcome", { to: "ann" });
  api = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    authorize: playgroundAuth.jobsApiAuthorize,
    actions: [...JOBS_API_ACTIONS],
    csrf: { header: "x-bun-jobs-csrf" },
    logger: noopLogger,
  });
  const ui = jobsUi({
    api,
    basePath: "/jobs",
    dev: true,
    logger: noopLogger,
    authorize: playgroundAuth.uiAuthorize,
    unauthorized: playgroundUnauthorized,
  });
  app = new BunHttpAdapter(0, { logger: noopLogger });
  playgroundAuth.mount(app);
  app.use(api.basePath, api.router);
  app.use(ui.basePath, ui.router);
  signInUi = mountSignIn(app, ui.basePath, playgroundAuth);
  server = await app.listen(0, "127.0.0.1");
}, 30_000);

afterAll(async () => {
  await api.close();
  await app.close();
  await jobs.close();
  await playgroundAuth.stop();
});

/** The `Cookie` header a browser would send back after `response`, merged over `cookie`. */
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
    if (/max-age=0/i.test(line) || pair.endsWith("=")) {
      jar.delete(name);
    } else {
      jar.set(name, pair);
    }
  }
  return [...jar.values()].join("; ");
}

/** A JSON call to better-auth, as the sign-in pages make it (with `cookie`, the browser's cookies). */
function authCall(path: string, body: unknown, cookie = "") {
  return app.fetch(`${ORIGIN}${AUTH_BASE}${path}`, {
    method: "POST",
    // Not loopback: better-auth records 127.0.0.1 under `bun test` when it
    // finds no address, so only another address shows the header at work.
    remoteAddress: "198.51.100.7",
    headers: {
      origin: ORIGIN,
      ...(cookie === "" ? {} : { cookie }),
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/** The sign-in page's first step: the address and password. */
function submit(email: string, password: string) {
  return authCall("/sign-in/email", { email, password });
}

/** The two-factor page's step: the code, with the cookie the first step set. */
function verify(cookie: string, code: string) {
  return authCall("/two-factor/verify-totp", { code }, cookie);
}

/** The password, then the code, as the pages send them: the last answer and the browser's cookie after it. */
async function signIn(email: string, options: { code?: string } = {}) {
  const first = await submit(email, OPERATOR_PASSWORD);
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
  const half = cookieAfter(first);
  const code = options.code ?? totpCode(playgroundAuth.totpUri(email));
  const second = await verify(half, code);
  return { response: second, cookie: cookieAfter(second, half) };
}

/** Signs an operator in (password and code) and answers their cookie. */
async function signedIn(email: string): Promise<string> {
  const { response, cookie } = await signIn(email);
  expect(response.status).toBe(200);
  return cookie;
}

/** The signed-in user's email, role and recorded address, through better-auth's own route. */
async function session(cookie: string) {
  const response = await app.fetch(`${ORIGIN}${AUTH_BASE}/get-session`, {
    headers: { cookie },
  });
  return (await response.json()) as {
    user: { email: string; role: string };
    session: { ipAddress: string };
  } | null;
}

/** The status of a request, as the user with `cookie` (or nobody). */
async function statusOf(
  path: string,
  cookie?: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<number> {
  const response = await app.fetch(`${ORIGIN}${path}`, {
    ...init,
    headers: {
      ...init.headers,
      ...(cookie === undefined ? {} : { cookie }),
    },
  });
  await response.arrayBuffer();
  return response.status;
}

describe("the sign-in pages", () => {
  it("are authUi()'s, with its unauthorized as the other UIs' option", () => {
    expect(signInUi.basePath).toBe(AUTH_UI_BASE);
    expect<unknown>(signInUi.unauthorized).toEqual(playgroundUnauthorized);
    expect(signInUi.links.signIn("/jobs/queues")).toBe(
      `${SIGN_IN_PATH}?returnTo=%2Fjobs%2Fqueues`,
    );
  });

  it("serve the sign-in page and its two-factor step, under the pages' CSP", async () => {
    for (const path of [SIGN_IN_PATH, `${AUTH_UI_BASE}/two-factor`]) {
      const response = await app.fetch(`${ORIGIN}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toStartWith("text/html");
      expect(response.headers.get("content-security-policy")).toContain(
        "script-src 'self' 'nonce-",
      );
      // The internal operators are never offered.
      const html = await response.text();
      for (const internal of Object.values(INTERNAL_OPERATORS)) {
        expect(html).not.toContain(internal);
      }
    }
  });

  it("describe the instance: password and TOTP, no sign-up, the operators as the fields' examples", async () => {
    const response = await app.fetch(`${ORIGIN}${AUTH_UI_BASE}/config.json`);
    const config = (await response.json()) as AuthUiConfig;
    expect(config.description.authBase).toBe(AUTH_BASE);
    expect(config.description.signIn.email).toBe(true);
    expect(config.description.twoFactor.enabled).toBe(true);
    expect(config.pages.signUp).toBe(false);
    expect(config.afterSignIn).toBe("/jobs");
    expect(config.returnParam).toBe("returnTo");
    const messages = JSON.stringify(config.i18n?.messages);
    expect(messages).toContain(OPERATORS[0].email);
    expect(messages).toContain(OPERATOR_PASSWORD);
  });

  it("ask a TOTP-enabled operator for a code; the password alone is no session", async () => {
    const response = await submit(OPERATORS[0].email, OPERATOR_PASSWORD);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ twoFactorRedirect: true });
    // Negative control: better-auth's two-factor cookie is not a session.
    expect(await session(cookieAfter(response))).toBeNull();
    expect(await statusOf("/jobs-api/queues", cookieAfter(response))).toBe(401);
  });

  it("refuse a wrong code, and make no session", async () => {
    const right = totpCode(playgroundAuth.totpUri(OPERATORS[1].email));
    const wrong = String((Number(right) + 1) % 1_000_000).padStart(6, "0");
    const { response, cookie } = await signIn(OPERATORS[1].email, {
      code: wrong,
    });
    expect(response.status).toBe(401);
    expect(await session(cookie)).toBeNull();
  });

  it("each operator's otpauth URI names the playground and is TOTP", () => {
    for (const operator of OPERATORS) {
      const uri = new URL(playgroundAuth.totpUri(operator.email));
      expect(uri.protocol).toBe("otpauth:");
      expect(uri.host).toBe("totp");
      expect(uri.searchParams.get("issuer")).toBe("bun-node playground");
    }
  });

  it("refuse a wrong password, and make no session", async () => {
    const response = await submit(OPERATORS[0].email, "not the password");
    expect(response.status).toBe(401);
    expect(await session(cookieAfter(response))).toBeNull();
  });

  it("sign a seeded operator in, with its role and the client's address", async () => {
    for (const operator of OPERATORS) {
      const { response, cookie } = await signIn(operator.email);
      expect(response.status).toBe(200);
      const found = await session(cookie);
      expect(found?.user.email).toBe(operator.email);
      expect(found?.user.role).toBe(operator.role);
      expect(found?.session.ipAddress).toBe("198.51.100.7");
    }
  });

  it("go back only to a page on this host, never to the pages themselves", async () => {
    const config = (await (
      await app.fetch(`${ORIGIN}${AUTH_UI_BASE}/config.json`)
    ).json()) as AuthUiConfig;
    const back = (value: string) =>
      safeReturnTo(value, {
        origin: ORIGIN,
        basePath: config.basePath,
        returnOrigins: config.returnOrigins,
        fallback: config.afterSignIn,
      });
    expect(back("/jobs/queues")).toBe("/jobs/queues");
    for (const value of [
      "//evil.test/x",
      "https://evil.test/",
      "\\\\x",
      SIGN_IN_PATH,
      SIGN_OUT_PATH,
    ]) {
      expect(back(value)).toBe("/jobs");
    }
  });

  it("refuse the internal operator with the operators' password", async () => {
    expect((await submit(INTERNAL_OPERATOR, OPERATOR_PASSWORD)).status).toBe(
      401,
    );
  });
});

describe("closed by default", () => {
  it("signed out: the API answers 401, the UI's page a 303 to sign in", async () => {
    expect(await statusOf("/jobs-api/queues")).toBe(401);
    const page = await app.fetch(`${ORIGIN}/jobs/queues`, {
      headers: { accept: "text/html" },
    });
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toBe(
      `${SIGN_IN_PATH}?returnTo=%2Fjobs%2Fqueues`,
    );
  });

  it("the viewer reads and gets 403 on a write; the admin may write", async () => {
    const viewer = await signedIn("viewer@playground.test");
    const admin = await signedIn("admin@playground.test");
    const pause = { method: "POST", headers: WRITE, body: "{}" };
    expect(await statusOf("/jobs-api/queues", viewer)).toBe(200);
    expect(await statusOf("/jobs-api/queues/mail", viewer)).toBe(200);
    expect(await statusOf("/jobs/queues", viewer)).toBe(200);
    // The map the jobs UI draws its buttons from: no write for the viewer.
    const permissions = (await (
      await app.fetch(`${ORIGIN}/jobs-api/meta/permissions`, {
        headers: { cookie: viewer },
      })
    ).json()) as { actions: Record<string, boolean> };
    const granted = Object.entries(permissions.actions)
      .filter(([, allowed]) => allowed)
      .map(([action]) => action);
    expect(granted).toContain("queues.list");
    expect(
      granted.filter((action) =>
        JOBS_API_MUTATIONS.has(action as JobsApiAction),
      ),
    ).toEqual([]);
    expect(await statusOf("/jobs-api/queues/mail/pause", viewer, pause)).toBe(
      403,
    );
    expect(await statusOf("/jobs-api/queues/mail/pause", admin, pause)).toBe(
      200,
    );
    expect(await statusOf("/jobs-api/queues/mail/resume", admin, pause)).toBe(
      200,
    );
  });

  it("the viewer's actions are bun-jobs' reads: no mutation, no opt-in", () => {
    expect(VIEWER_ACTIONS.length).toBeGreaterThan(0);
    for (const action of VIEWER_ACTIONS) {
      expect(JOBS_API_MUTATIONS.has(action)).toBe(false);
    }
    expect(VIEWER_ACTIONS).not.toContain("providers.read");
    expect(VIEWER_ACTIONS).toContain("queues.read");
  });

  it("a user no rule names gets 403", async () => {
    const response = await app.fetch(`${ORIGIN}${AUTH_BASE}/sign-up/email`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        email: "stranger@example.test",
        password: OPERATOR_PASSWORD,
        name: "Stranger",
      }),
    });
    const stranger = cookieAfter(response);
    expect(await statusOf("/jobs-api/queues", stranger)).toBe(403);
    expect(await statusOf("/jobs/queues", stranger)).toBe(403);
  });

  it("signing out ends the session: its cookie is refused after", async () => {
    const cookie = await signedIn("admin@playground.test");
    expect(await statusOf("/jobs-api/queues", cookie)).toBe(200);
    // The sign-out page is served; it calls better-auth's /sign-out.
    expect(await statusOf(SIGN_OUT_PATH, cookie)).toBe(200);
    const out = await authCall("/sign-out", {}, cookie);
    expect(out.status).toBe(200);
    expect(await statusOf("/jobs-api/queues", cookieAfter(out, cookie))).toBe(
      401,
    );
    // Negative control: the cookie from before signing out is no longer a session.
    expect(await statusOf("/jobs-api/queues", cookie)).toBe(401);
  });
});

describe("the summon board's loopback read", () => {
  const url = () => `http://127.0.0.1:${server.port}/jobs-api/summon`;

  it("reads with the internal operator's credential", async () => {
    const board = new UnitBoard();
    board.attach(jobs, url(), [], () => playgroundAuth.internalHeaders());
    const status = await board.summonStatus();
    expect("error" in status ? status.error : undefined).toBeUndefined();
  });

  it("fails without it: the API's 401", async () => {
    const board = new UnitBoard();
    board.attach(jobs, url(), []);
    const status = await board.summonStatus();
    expect("error" in status ? status.error : "").toContain("answered 401");
  });
});
