/**
 * The control plane's idle timeout: the server signs out an operator who
 * leaves the security admin unattended, or locks their screen, whatever
 * their browser does. A fake clock moves the minutes along.
 *
 * ```bash
 * bun 20-control/idle-timeout.ts
 * ```
 *
 * - **The host's hooks** (`sessions`): `end` signs the person out of the
 *   app, `factors` and `verify` say what unlocks a locked screen and check
 *   it. `authenticate` must give a `sessionId`; a caller without one (a
 *   script) is exempt.
 * - **The setting** is off until an admin saves it (`PUT /session-policy`,
 *   `sessions:write`). `GET /session` then says how long the timeout is
 *   (`idle.timeoutMs`) and how much of it is left (`idle.remainingMs`).
 * - **What counts**: what the browser reports (`POST /session/activity`) of
 *   the kinds the setting chose, and changes. Reading, polling and the live
 *   stream never do. In the last `warnBefore`, only `confirm` ("Stay signed
 *   in") and a change count.
 * - **At the end** every request of that session is `401 session_expired`,
 *   `end` is called and `session.expire` audited; with `onExpire: "lock"`
 *   it is `401 session_locked` until `POST /session/unlock` gets the
 *   password, five tries at most.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import type {
  SessionPolicy,
  SessionStateDto,
} from "@kingsleyweb/bun-security/control/contract";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { check, checkEqual, summary } from "../shared/check";
import { fakeClock } from "../shared/facts";
import { show, step, title } from "../shared/console";

title("the idle timeout: sign out, or lock, an inactive operator");

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const clock = fakeClock();

/** The sessions the host's `end` signed out. */
const ended: string[] = [];
/** Each operator's password, as the host's sign-in would check it. */
const passwords: Record<string, string> = {
  alice: "alice-pw",
  carol: "carol-pw",
};

const api = createSecurityApi({
  store: memoryStore({ now: clock.now }),
  // The host's sign-in: the operator in `x-op`, their session in
  // `x-session` (a script sends none).
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    if (id === null) return null;
    const session = req.request.headers.get("x-session");
    return {
      id,
      name: id,
      ...(session === null ? {} : { sessionId: session }),
    };
  },
  owners: ["alice", "carol", "robot"],
  allowWithoutStepUp: true,
  sessions: {
    // Your app's sign-out: here, a list.
    end: (operator) => {
      ended.push(operator.sessionId!);
    },
    // What unlocks a locked screen, and the check of what was typed.
    factors: () => ["password"],
    verify: (_req, operator, given) =>
      given.password === passwords[operator.id],
  },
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
  now: clock.now,
  logger: () => {},
});
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);

/** What this example reads of the answers: each optional, as each answer has some. */
interface Answer extends Partial<SessionStateDto> {
  /** A problem's code. */
  readonly code?: string;
  /** A wrong unlock's tries left. */
  readonly attemptsLeft?: number;
  /** The setting's revision. */
  readonly revision?: number | null;
  /** A page of the audit log. */
  readonly items?: readonly {
    readonly action: string;
    readonly phase: string;
  }[];
}

/** Calls the API as `op` on `session` (`null`: no session, a script). */
async function call(
  method: string,
  route: string,
  op: string,
  session: string | null,
  body?: unknown,
) {
  const response = await app.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      // Every mutation carries the CSRF header (any value).
      "x-bun-security-csrf": "1",
      "x-op": op,
      ...(session === null ? {} : { "x-session": session }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Answer,
  };
}

/** Alice in the browser, on her first session. */
const alice = (method: string, route: string, body?: unknown) =>
  call(method, route, "alice", "s-alice-1", body);

/** Saves the setting as `op`, at the revision it has now. */
async function save(
  policy: Partial<SessionPolicy>,
  op = "carol",
  session = "s-carol",
) {
  const now = await call("GET", "/session-policy", op, session);
  return await call("PUT", "/session-policy", op, session, {
    policy: {
      enabled: true,
      timeout: "2m",
      warnBefore: "30s",
      activity: ["pointer", "keyboard", "navigation", "write"],
      onExpire: "logout",
      unlockWith: "password",
      ...policy,
    },
    revision: now.body.revision ?? null,
  });
}

/* ------------------------------------------------------------------ */
step("off until an admin turns it on: GET /session has no idle object");

checkEqual(
  "the API has the hooks (GET /meta's sessions)",
  ((await alice("GET", "/meta")).body as { sessions?: boolean }).sessions,
  true,
);
checkEqual("idle: null", (await alice("GET", "/session")).body.idle, null);

/* ------------------------------------------------------------------ */
step("on: two minutes, warned 30 seconds before");

checkEqual("saved", (await save({})).status, 200);
const first = (await alice("GET", "/session")).body.idle!;
show("GET /session's idle", first);
checkEqual(
  "the timeout's length, what is left, the warning",
  [first.timeoutMs, first.remainingMs, first.warnBeforeMs, first.state],
  [2 * MINUTE, 2 * MINUTE, 30 * SECOND, "active"],
);

/* ------------------------------------------------------------------ */
step("polling never counts; what the browser reports does");

clock.advance(MINUTE);
checkEqual("a screen reads", (await alice("GET", "/services")).status, 200);
const polled = (await alice("GET", "/session")).body.idle!;
checkEqual(
  "a minute later, a minute left (asking extended nothing); the length is the same",
  [polled.remainingMs, polled.timeoutMs],
  [MINUTE, 2 * MINUTE],
);
// Negative control: a kind the setting did not choose counts for nothing.
const scrolled = (
  await alice("POST", "/session/activity", { kinds: ["scroll"] })
).body.idle!;
checkEqual(
  "a scroll (not chosen): still a minute",
  scrolled.remainingMs,
  MINUTE,
);
const moved = (await alice("POST", "/session/activity", { kinds: ["pointer"] }))
  .body.idle!;
checkEqual(
  "the pointer moved: the whole timeout again",
  moved.remainingMs,
  2 * MINUTE,
);

/* ------------------------------------------------------------------ */
step("in the last 30 seconds only Stay signed in (confirm) counts");

clock.advance(100 * SECOND);
const warned = (
  await alice("POST", "/session/activity", { kinds: ["pointer"] })
).body.idle!;
checkEqual(
  "the pointer, 20 s before the end: still 20 s",
  warned.remainingMs,
  20 * SECOND,
);
const stayed = (
  await alice("POST", "/session/activity", { kinds: ["confirm"] })
).body.idle!;
checkEqual("Stay signed in: the whole timeout", stayed.remainingMs, 2 * MINUTE);

/* ------------------------------------------------------------------ */
step("two minutes with nothing: signed out");

clock.advance(2 * MINUTE + SECOND);
const refused = await alice("GET", "/services");
show("the next request", refused);
checkEqual(
  "401 session_expired",
  [refused.status, refused.body.code],
  [401, "session_expired"],
);
checkEqual("the host's end signed the session out", ended, ["s-alice-1"]);
checkEqual(
  "the old session stays refused, GET /session too",
  (await alice("GET", "/session")).body.code,
  "session_expired",
);
const again = await call("GET", "/session", "alice", "s-alice-2");
checkEqual(
  "signed in again (a new session): a fresh timeout",
  [again.status, again.body.idle?.remainingMs],
  [200, 2 * MINUTE],
);
const audit = await call(
  "GET",
  "/audit?direction=asc&limit=200",
  "carol",
  "s-carol",
);
check(
  "audited: session.expire",
  (audit.body.items ?? []).some((entry) => entry.action === "session.expire"),
  audit.body.items?.map((entry) => entry.action),
);

/* ------------------------------------------------------------------ */
step("a caller without a session (a script) is exempt");

clock.advance(60 * MINUTE);
checkEqual(
  "an hour later, no session id: still 200",
  (await call("GET", "/services", "robot", null)).status,
  200,
);

/* ------------------------------------------------------------------ */
step("onExpire: lock — the screen locks, the password opens it");

// Carol was idle that hour too, so she signs in again first.
checkEqual(
  "saved, on carol's new session",
  (await save({ onExpire: "lock" }, "carol", "s-carol-2")).status,
  200,
);
// The browser asks about its session: it shows a lock screen, so it may lock.
const asked = (await call("GET", "/session", "carol", "s-carol-2")).body.idle!;
checkEqual(
  "carol's session: the same two minutes",
  [asked.timeoutMs, asked.onExpire],
  [2 * MINUTE, "lock"],
);
clock.advance(2 * MINUTE + SECOND);
const locked = await call("GET", "/services", "carol", "s-carol-2");
checkEqual(
  "401 session_locked",
  [locked.status, locked.body.code],
  [401, "session_locked"],
);
const state = (await call("GET", "/session", "carol", "s-carol-2")).body.idle!;
show("GET /session while locked", state);
checkEqual(
  "locked: nothing left of a two-minute timeout",
  [state.state, state.remainingMs, state.timeoutMs, state.unlockWith],
  ["locked", 0, 2 * MINUTE, "password"],
);
const wrong = await call("POST", "/session/unlock", "carol", "s-carol-2", {
  password: "guess",
});
checkEqual(
  "a wrong password: 422 unlock_failed, 4 tries left",
  [wrong.status, wrong.body.code, wrong.body.attemptsLeft],
  [422, "unlock_failed", 4],
);
const opened = await call("POST", "/session/unlock", "carol", "s-carol-2", {
  password: "carol-pw",
});
checkEqual(
  "the right one: open, the whole timeout again",
  [opened.status, opened.body.idle?.state, opened.body.idle?.remainingMs],
  [200, "active", 2 * MINUTE],
);
checkEqual(
  "the page goes on where it was",
  (await call("GET", "/services", "carol", "s-carol-2")).status,
  200,
);
checkEqual("a lock is not a sign-out: end was not called", ended, [
  "s-alice-1",
]);

api.close();
summary();
