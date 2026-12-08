/**
 * bun-security's control plane gated by better-auth: `authOperator` is
 * `createSecurityApi`'s `authenticate` and `sessionStepUp` its `stepUp`.
 * Run through the adapter's `fetch()`, with no socket.
 *
 * ```bash
 * bun 04-security/control-plane.ts
 * ```
 *
 * - `authOperator(auth)`: the session's user is the operator (the user id,
 *   the name, the session id, never its token); no session is a `401`. An
 *   operator still needs a role: here the owner is the one user named in
 *   `owners`, and anyone else signed in is refused with a `403`.
 * - `sessionStepUp(auth, { maxAge, challenge })`: a guarded change (publishing
 *   a policy) goes ahead only on a session created within `maxAge`. An older
 *   one is answered `401 step_up_required` with `challenge`'s URL, where the
 *   app signs the user in again; that makes a new session, and the change
 *   goes ahead.
 * - Step-up rests on the session's age alone: better-auth 1.7 records
 *   nothing on a session about which factors made it.
 *
 * The example's database is better-auth's memory adapter over an object it
 * keeps, so it can make a session eleven minutes old without waiting.
 */
import { generateKeyPairSync } from "node:crypto";
import { mountAuth } from "@kingsleyweb/bun-auth";
import { authOperator, sessionStepUp } from "@kingsleyweb/bun-auth/security";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin } from "better-auth/plugins";
import { cookieOf, jsonPost, PASSWORD, sharedOptions } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("authOperator and sessionStepUp on bun-security's control plane");

/** better-auth's tables, kept here so the example can age a session. */
const db: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
};
const auth = betterAuth({
  ...sharedOptions(memoryAdapter(db)),
  plugins: [admin()],
});

/** Where the operator signs in again; the app's own page. */
const STEP_UP_URL = "/sign-in?step-up=1";

const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth);

/** Signs `email` up through better-auth's route: its user id and session cookie. */
async function signUp(email: string, name: string) {
  const response = await app.fetch(
    "/api/auth/sign-up/email",
    jsonPost({ email, password: PASSWORD, name }),
  );
  const body = (await response.json()) as { user: { id: string } };
  return { id: body.user.id, cookie: cookieOf(response) };
}

const owner = await signUp("olu@example.test", "Olu Owner");
const other = await signUp("sam@example.test", "Sam");

const api = createSecurityApi({
  store: memoryStore(),
  authenticate: authOperator(auth),
  owners: [owner.id],
  stepUp: sessionStepUp(auth, {
    maxAge: "10m",
    challenge: () => STEP_UP_URL,
  }),
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  basePath: "/admin/security-api",
  logger: noopLogger,
});
app.use(api.basePath, api.router);

/** What the example reads of the API's answers. */
interface Answer {
  /** A problem's code. */
  readonly code?: string;
  /** A step-up problem's URL. */
  readonly stepUpUrl?: string;
  /** A published version. */
  readonly version?: { readonly number: number };
}

/** Calls the control plane with `cookie` (none: signed out). */
async function call(
  method: string,
  route: string,
  cookie: string | undefined,
  body?: unknown,
) {
  const response = await app.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      // Every mutation carries the CSRF header (any value).
      "x-bun-security-csrf": "1",
      ...(cookie === undefined ? {} : { cookie }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Answer,
  };
}

/* ------------------------------------------------------------------ */
step("authOperator: the session's user is the operator");
checkEqual(
  "signed out: 401",
  (await call("GET", "/meta", undefined)).status,
  401,
);
checkEqual(
  "the owner's session: 200",
  (await call("GET", "/meta", owner.cookie)).status,
  200,
);
const asOther = await call("POST", "/groups", other.cookie, {
  id: "storefront",
  name: "Storefront",
});
show("another user creates a group", asOther.status);
checkEqual("signed in but no operator role: 403", asOther.status, 403);

/* ------------------------------------------------------------------ */
step("sessionStepUp: a recent session publishes");
checkEqual(
  "a draft",
  (
    await call("PUT", "/policies/global/draft", owner.cookie, {
      policy: {},
      revision: null,
    })
  ).status,
  200,
);
const first = await call("POST", "/policies/global/publish", owner.cookie, {
  expectedHead: null,
});
checkEqual("a session made just now: published", first.status, 200);

/* ------------------------------------------------------------------ */
step("an aged session: 401 step_up_required, then a fresh sign-in");
// As if the owner signed in eleven minutes ago.
for (const session of db.session ?? []) {
  const created = session.createdAt;
  const at = created instanceof Date ? created.getTime() : Date.now();
  session.createdAt = new Date(at - 11 * 60_000);
}
const read = (await call("GET", "/policies/global", owner.cookie)).body as {
  head?: { id: string };
};
await call("PUT", "/policies/global/draft", owner.cookie, {
  policy: { limits: [] },
  revision: null,
});
const stale = await call("POST", "/policies/global/publish", owner.cookie, {
  expectedHead: read.head?.id ?? null,
});
show("publish on the aged session", stale);
checkEqual("401", stale.status, 401);
checkEqual("step_up_required", stale.body.code, "step_up_required");
checkEqual("the challenge's URL", stale.body.stepUpUrl, STEP_UP_URL);

const again = await app.fetch(
  "/api/auth/sign-in/email",
  jsonPost({ email: "olu@example.test", password: PASSWORD }),
);
checkEqual("signed in again", again.status, 200);
const fresh = await call("POST", "/policies/global/publish", cookieOf(again), {
  expectedHead: read.head?.id ?? null,
});
show("publish on the new session", fresh.status);
checkEqual("published", fresh.status, 200);

// Negative control: the aged session is still the operator's, but not a
// recent one: the next guarded change on it is asked to step up again.
await call("PUT", "/policies/global/draft", owner.cookie, {
  policy: {},
  revision: null,
});
const head = (await call("GET", "/policies/global", owner.cookie)).body as {
  head?: { id: string };
};
const oldAgain = await call("POST", "/policies/global/publish", owner.cookie, {
  expectedHead: head.head?.id ?? null,
});
check(
  "the aged cookie still steps up",
  oldAgain.status === 401 && oldAgain.body.code === "step_up_required",
  oldAgain,
);

summary();
