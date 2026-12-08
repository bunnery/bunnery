/**
 * bun-security's idle timeout over better-auth: `authSessions(auth)` is
 * `createSecurityApi`'s `sessions` hooks, so an operator who leaves the
 * security admin unattended has their screen locked (their password opens
 * it) or is signed out of the whole app. Run through the adapter's
 * `fetch()`, with no socket; the control plane runs on a fake clock,
 * better-auth on the real one.
 *
 * ```bash
 * bun 04-security/idle-timeout.ts
 * ```
 *
 * - `sessions: { ...authSessions(auth), maxIdle: "10m" }`: `maxIdle` turns
 *   the timeout on from the start, at most that long; an admin may shorten
 *   it (`PUT /session-policy`), never lengthen it. `GET /session` says how
 *   long it is (`idle.timeoutMs`).
 * - **Locked** (`onExpire: "lock"`): every request is `401 session_locked`,
 *   but the better-auth session stays. `verify` checks the password with
 *   better-auth on that session (no new one is made).
 * - **Signed out** (`onExpire: "logout"`): `end` deletes the better-auth
 *   session and, on the request that found it, clears its cookies, so the
 *   person is signed out of every page that shares the sign-in.
 */
import { mountAuth } from "@kingsleyweb/bun-auth";
import { authOperator, authSessions } from "@kingsleyweb/bun-auth/security";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { generateKeyPairSync } from "node:crypto";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import type {
  SessionPolicy,
  SessionStateDto,
} from "@kingsleyweb/bun-security/control/contract";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { cookieOf, jsonPost, makeAuth, PASSWORD } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("authSessions: the idle timeout locks the screen or signs out");

const MINUTE = 60_000;
let now = Date.now();
const clock = { now: () => now, advance: (ms: number) => (now += ms) };

const auth = makeAuth();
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

/** Whether better-auth still has the session `cookie` carries. */
async function signedIn(cookie: string): Promise<boolean> {
  return (
    (await auth.api.getSession({ headers: new Headers({ cookie }) })) !== null
  );
}

const ada = await signUp("ada@example.test", "Ada");
const sam = await signUp("sam@example.test", "Sam");

const api = createSecurityApi({
  store: memoryStore({ now: clock.now }),
  now: clock.now,
  authenticate: authOperator(auth),
  owners: [ada.id],
  allowWithoutStepUp: true,
  sessions: { ...authSessions(auth), maxIdle: "10m" },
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
interface Answer extends Partial<SessionStateDto> {
  /** A problem's code. */
  readonly code?: string;
  /** A wrong unlock's tries left. */
  readonly attemptsLeft?: number;
  /** The setting's revision. */
  readonly revision?: number | null;
}

/** Calls the control plane with `cookie`: the status, the body and the cookies it set. */
async function call(
  method: string,
  route: string,
  cookie: string,
  body?: unknown,
) {
  const response = await app.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      // Every mutation carries the CSRF header (any value).
      "x-bun-security-csrf": "1",
      cookie,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Answer,
    setCookie: response.headers.getSetCookie(),
  };
}

/** Saves the idle timeout as Ada, at the revision it has now. */
async function save(policy: Partial<SessionPolicy>) {
  const read = await call("GET", "/session-policy", ada.cookie);
  return await call("PUT", "/session-policy", ada.cookie, {
    policy: {
      enabled: true,
      timeout: "2m",
      warnBefore: "30s",
      activity: ["pointer", "keyboard", "navigation", "write"],
      onExpire: "lock",
      unlockWith: "password",
      ...policy,
    },
    revision: read.body.revision ?? null,
  });
}

/* ------------------------------------------------------------------ */
step("maxIdle: on from the start, at most ten minutes");

const first = (await call("GET", "/session", ada.cookie)).body.idle;
show("GET /session's idle", first);
checkEqual("ten minutes (idle.timeoutMs)", first?.timeoutMs, 10 * MINUTE);
// Negative control: the ceiling holds against an admin.
const longer = await save({ timeout: "11m" });
checkEqual("a longer setting: 422", longer.status, 422);
checkEqual("two minutes, locking: saved", (await save({})).status, 200);
const asked = (await call("GET", "/session", ada.cookie)).body.idle;
checkEqual(
  "GET /session: two minutes, and it locks",
  [asked?.timeoutMs, asked?.onExpire, asked?.unlockWith],
  [2 * MINUTE, "lock", "password"],
);

/* ------------------------------------------------------------------ */
step("locked after two idle minutes; the password opens it");

clock.advance(2 * MINUTE + 1_000);
const locked = await call("GET", "/meta", ada.cookie);
checkEqual(
  "401 session_locked",
  [locked.status, locked.body.code],
  [401, "session_locked"],
);
check("the better-auth session stays", await signedIn(ada.cookie));
const wrong = await call("POST", "/session/unlock", ada.cookie, {
  password: "not the password",
});
checkEqual(
  "a wrong password (verify asked better-auth): 422, 4 tries left",
  [wrong.status, wrong.body.code, wrong.body.attemptsLeft],
  [422, "unlock_failed", 4],
);
const opened = await call("POST", "/session/unlock", ada.cookie, {
  password: PASSWORD,
});
checkEqual(
  "the right one: open again for the whole two minutes",
  [opened.status, opened.body.idle?.state, opened.body.idle?.remainingMs],
  [200, "active", 2 * MINUTE],
);
checkEqual(
  "and the same session goes on",
  (await call("GET", "/meta", ada.cookie)).status,
  200,
);

/* ------------------------------------------------------------------ */
step("signed out: the better-auth session goes, and its cookies");

checkEqual(
  "onExpire: logout, saved",
  (await save({ onExpire: "logout" })).status,
  200,
);
clock.advance(2 * MINUTE + 1_000);
const expired = await call("GET", "/meta", ada.cookie);
show("the next request's Set-Cookie", expired.setCookie);
checkEqual(
  "401 session_expired",
  [expired.status, expired.body.code],
  [401, "session_expired"],
);
check(
  "its session cookie is cleared (Max-Age=0)",
  expired.setCookie.some(
    (line) =>
      line.startsWith("better-auth.session_token=") && /max-age=0/i.test(line),
  ),
  expired.setCookie,
);
checkEqual(
  "better-auth no longer has Ada's session",
  await signedIn(ada.cookie),
  false,
);
// Negative control: only the idle person is signed out.
checkEqual(
  "Sam, signed in to the same app, still is",
  await signedIn(sam.cookie),
  true,
);

api.close();
summary();
