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
 * A step-up keeps the tab signed in until its code is in: its password
 * answer leaves the session's cookies alone, where a plain sign-in's
 * expires them (the control), and it refuses another operator's address.
 */
import type { Server } from "bun";
import type { JobsApiAction } from "@kingsleyweb/bun-jobs";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import {
  BunJobs,
  createJobsApi,
  JOBS_API_ACTIONS,
  JOBS_API_MUTATIONS,
  MemoryDriver,
} from "@kingsleyweb/bun-jobs";
import { jobsUi } from "@kingsleyweb/bun-ui/jobs";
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
  mountSignIn,
  playgroundUnauthorized,
  SIGN_IN_PATH,
  SIGN_OUT_PATH,
  STEP_UP_MESSAGE_TYPE,
  STEP_UP_PARAM,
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
  mountSignIn(app, ui.basePath, playgroundAuth);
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

/** The query the sign-in forms carry: `returnTo`, and the step-up flag. */
function queryOf(returnTo: string, stepUp: boolean): string {
  return `returnTo=${encodeURIComponent(returnTo)}${stepUp ? `&${STEP_UP_PARAM}=1` : ""}`;
}

/** Submits the sign-in form (with `cookie`, the browser's cookies: none by default). */
function submit(
  email: string,
  password: string,
  returnTo = "/jobs/queues",
  stepUp = false,
  cookie = "",
) {
  return app.fetch(
    `${ORIGIN}${SIGN_IN_PATH}/submit?${queryOf(returnTo, stepUp)}`,
    {
      method: "POST",
      // Not loopback: better-auth records 127.0.0.1 under `bun test` when it
      // finds no address, so only another address shows the header at work.
      remoteAddress: "198.51.100.7",
      headers: {
        origin: ORIGIN,
        ...(cookie === "" ? {} : { cookie }),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ email, password }).toString(),
    },
  );
}

/** Submits the code form, with the cookie the password form set. */
function verify(
  cookie: string,
  code: string,
  returnTo = "/jobs/queues",
  stepUp = false,
) {
  return app.fetch(
    `${ORIGIN}${SIGN_IN_PATH}/totp?${queryOf(returnTo, stepUp)}`,
    {
      method: "POST",
      remoteAddress: "198.51.100.7",
      headers: {
        origin: ORIGIN,
        cookie,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ code }).toString(),
    },
  );
}

/** The password form, then the code form: the last answer and the browser's cookie after it. */
async function signIn(
  email: string,
  options: { returnTo?: string; stepUp?: boolean; code?: string } = {},
) {
  const { returnTo = "/jobs/queues", stepUp = false } = options;
  const first = await submit(email, OPERATOR_PASSWORD, returnTo, stepUp);
  expect(first.status).toBe(200);
  expect(await first.text()).toContain('id="verify-code"');
  const half = cookieAfter(first);
  const code = options.code ?? totpCode(playgroundAuth.totpUri(email));
  const second = await verify(half, code, returnTo, stepUp);
  return { response: second, cookie: cookieAfter(second, half) };
}

/** Signs an operator in (password and code) and answers their cookie. */
async function signedIn(email: string): Promise<string> {
  const { response, cookie } = await signIn(email);
  expect(response.status).toBe(303);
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

describe("the sign-in page", () => {
  it("serves the form, with a placeholder on every input", async () => {
    const response = await app.fetch(`${ORIGIN}${SIGN_IN_PATH}`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<form method="post"');
    const inputs = html.match(/<input [^>]*>/g) ?? [];
    expect(inputs.length).toBe(2);
    for (const input of inputs) {
      expect(input).toContain("placeholder=");
    }
    // The internal operators are never offered.
    for (const internal of Object.values(INTERNAL_OPERATORS)) {
      expect(html).not.toContain(internal);
    }
  });

  it("asks a TOTP-enabled operator for a code, with a placeholder; the password alone is no session", async () => {
    const response = await submit(OPERATORS[0].email, OPERATOR_PASSWORD);
    const html = await response.text();
    expect(response.status).toBe(200);
    const inputs = html.match(/<input [^>]*>/g) ?? [];
    expect(inputs.length).toBe(1);
    expect(inputs[0]).toContain('name="code"');
    expect(inputs[0]).toContain("placeholder=");
    // Negative control: better-auth's two-factor cookie is not a session.
    expect(await session(cookieAfter(response))).toBeNull();
    expect(await statusOf("/jobs-api/queues", cookieAfter(response))).toBe(401);
  });

  it("refuses a wrong code with a 401 and no session", async () => {
    const right = totpCode(playgroundAuth.totpUri(OPERATORS[1].email));
    const wrong = String((Number(right) + 1) % 1_000_000).padStart(6, "0");
    const { response, cookie } = await signIn(OPERATORS[1].email, {
      code: wrong,
    });
    expect(response.status).toBe(401);
    expect(await response.text()).toContain("Wrong or expired code.");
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

  it("refuses a wrong password with a 401 and no session", async () => {
    const response = await submit(OPERATORS[0].email, "not the password");
    expect(response.status).toBe(401);
    expect(await response.text()).toContain("Wrong email or password.");
    expect(await session(cookieAfter(response))).toBeNull();
  });

  it("signs a seeded operator in, with its role and the client's address", async () => {
    for (const operator of OPERATORS) {
      const { response, cookie } = await signIn(operator.email);
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("/jobs/queues");
      const found = await session(cookie);
      expect(found?.user.email).toBe(operator.email);
      expect(found?.user.role).toBe(operator.role);
      expect(found?.session.ipAddress).toBe("198.51.100.7");
    }
  });

  it("goes back only to a path on this host", async () => {
    for (const returnTo of ["//evil.test/x", "https://evil.test/", "\\\\x"]) {
      const { response } = await signIn(OPERATORS[1].email, { returnTo });
      expect(response.headers.get("location")).toBe("/jobs");
    }
  });

  it("a step-up ends on a page that tells the security UI and closes", async () => {
    const page = await app.fetch(
      `${ORIGIN}${SIGN_IN_PATH}?${queryOf("/security", true)}`,
    );
    expect(await page.text()).toContain("Confirm it is you");
    const before = await signedIn(OPERATORS[0].email);
    const { response, cookie } = await signIn(OPERATORS[0].email, {
      returnTo: "/security",
      stepUp: true,
    });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain(`type: "${STEP_UP_MESSAGE_TYPE}", ok: true`);
    expect(html).toContain("location.origin");
    expect(html).toContain("window.close()");
    // A new session: the step-up's fresh one.
    const [old, fresh] = await Promise.all([session(before), session(cookie)]);
    expect(fresh?.user.email).toBe(OPERATORS[0].email);
    expect(fresh?.session).not.toEqual(old?.session);
  });

  it("a step-up's password answer leaves the session's cookies alone; its code replaces them", async () => {
    const before = await signedIn(OPERATORS[0].email);
    const first = await submit(
      OPERATORS[0].email,
      OPERATOR_PASSWORD,
      "/security",
      true,
      before,
    );
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('id="verify-code"');
    const names = first.headers
      .getSetCookie()
      .map((line) => line.slice(0, line.indexOf("=")));
    expect(names.some((name) => name.includes("two_factor"))).toBe(true);
    expect(names.some((name) => name.includes("session"))).toBe(false);
    // Halfway, the tab is still signed in, on its old session.
    const half = cookieAfter(first, before);
    const midway = await session(half);
    expect(midway?.user.email).toBe(OPERATORS[0].email);
    const second = await verify(
      half,
      totpCode(playgroundAuth.totpUri(OPERATORS[0].email)),
      "/security",
      true,
    );
    expect(second.status).toBe(200);
    const after = await session(cookieAfter(second, half));
    expect(after?.user.email).toBe(OPERATORS[0].email);
    expect(after?.session).not.toEqual(midway?.session);
  });

  it("negative control: a plain sign-in's password answer expires the session cookie", async () => {
    const before = await signedIn(OPERATORS[0].email);
    const first = await submit(
      OPERATORS[0].email,
      OPERATOR_PASSWORD,
      "/security",
      false,
      before,
    );
    expect(first.status).toBe(200);
    expect(await session(cookieAfter(first, before))).toBeNull();
  });

  it("a step-up is the signed-in operator's: their address is filled in, another is refused and sets no cookie", async () => {
    const before = await signedIn(OPERATORS[0].email);
    const form = await app.fetch(
      `${ORIGIN}${SIGN_IN_PATH}?${queryOf("/security", true)}`,
      { headers: { cookie: before } },
    );
    expect(await form.text()).toContain(`value="${OPERATORS[0].email}"`);
    const other = await submit(
      OPERATORS[1].email,
      OPERATOR_PASSWORD,
      "/security",
      true,
      before,
    );
    expect(other.status).toBe(401);
    expect(await other.text()).toContain(
      `Step up as ${OPERATORS[0].email}, who is signed in.`,
    );
    expect(other.headers.getSetCookie()).toEqual([]);
    expect((await session(before))?.user.email).toBe(OPERATORS[0].email);
  });

  it("negative control: without the flag, signing in redirects instead", async () => {
    const { response } = await signIn(OPERATORS[0].email, {
      returnTo: "/security",
    });
    expect(response.status).toBe(303);
    expect(await response.text()).not.toContain(STEP_UP_MESSAGE_TYPE);
  });

  it("refuses the internal operator with the operators' password", async () => {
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
    const out = await app.fetch(`${ORIGIN}${SIGN_OUT_PATH}?stay=1`, {
      headers: { cookie, origin: ORIGIN },
    });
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
