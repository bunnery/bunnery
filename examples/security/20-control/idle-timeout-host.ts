/**
 * The idle timeout set by the host and applied on the host's own routes:
 * `sessions.policy`, `sessions.maxIdle`, `unlockWith: "totp-or-password"`
 * and `api.sessions`. A fake clock moves the minutes along.
 *
 * ```bash
 * bun 20-control/idle-timeout-host.ts
 * ```
 *
 * - **`sessions.policy`** is the setting in force until an admin saves one,
 *   so the timeout is on from the start with no `PUT /session-policy`.
 *   **`sessions.maxIdle`** is the ceiling: a saved setting above it is
 *   refused, and a policy above it fails `createSecurityApi` at start-up.
 * - **`unlockWith: "totp-or-password"`** asks each person for what they
 *   have: their authenticator's code when `factors` lists `totp` for them,
 *   their password otherwise. `GET /session` gives the factor resolved for
 *   the caller, and the other one, given instead, is a wrong try.
 * - **`api.sessions.check(req, res)`** refuses a locked or expired session on
 *   your own routes, as the management API does, and never extends one.
 *   **`api.sessions.activity(req, ["write"], res)`** counts a change made
 *   there, so working in your app keeps the session open.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import type { SecurityApiOptions } from "@bunnery/security/control";
import type { SessionStateDto } from "@bunnery/security/control/contract";
import { memoryStore } from "@bunnery/security/store";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { fakeClock } from "../shared/facts";
import { show, step, title } from "../shared/console";

title("the idle timeout from the host, on the host's routes");

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const clock = fakeClock();

/** Who has an authenticator: dave does, erin does not. */
const factors: Record<string, readonly ("password" | "totp")[]> = {
  dave: ["password", "totp"],
  erin: ["password"],
};
/** What each operator's sign-in would accept. */
const secrets: Record<string, { password: string; code?: string }> = {
  dave: { password: "dave-pw", code: "123456" },
  erin: { password: "erin-pw" },
};

/** The options both instances share; `sessions` is what this example varies. */
const base = {
  store: memoryStore({ now: clock.now }),
  // The host's sign-in: the operator in `x-op`, their session in `x-session`.
  authenticate: (req: BunRequest) => {
    const id = req.request.headers.get("x-op");
    const session = req.request.headers.get("x-session");
    return id === null || session === null
      ? null
      : { id, name: id, sessionId: session };
  },
  owners: ["dave", "erin"],
  allowWithoutStepUp: true,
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
  bans: { apiKeys: false, users: false },
  now: clock.now,
  logger: () => {},
} satisfies Partial<SecurityApiOptions>;

/** The host's session hooks: a sign-out list, the factors, the check. */
const ended: string[] = [];
const hooks = {
  end: (operator: { sessionId?: string }) => {
    ended.push(operator.sessionId ?? "?");
  },
  factors: (operator: { id: string }) => factors[operator.id] ?? [],
  verify: (
    _req: BunRequest,
    operator: { id: string },
    given: { password?: string; code?: string },
  ) => {
    const secret = secrets[operator.id];
    if (secret === undefined) return false;
    return given.code !== undefined
      ? given.code === secret.code
      : given.password === secret.password;
  },
};

/* ------------------------------------------------------------------ */
step("a policy above maxIdle fails at start-up");
await checkRejects(
  "timeout 1h with maxIdle 30m",
  () =>
    Promise.resolve().then(() =>
      createSecurityApi({
        ...base,
        sessions: { ...hooks, maxIdle: "30m", policy: { timeout: "1h" } },
      }),
    ),
  { name: "ConfigError" },
);

const api = createSecurityApi({
  ...base,
  sessions: {
    ...hooks,
    maxIdle: "30m",
    policy: {
      enabled: true,
      timeout: "5m",
      warnBefore: "1m",
      onExpire: "lock",
      unlockWith: "totp-or-password",
    },
  },
});

/* ------------------------------------------------------------------ */
// The host's app: its own routes, checked by the idle timeout, beside the API.
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
app.use(async (req: BunRequest, res: BunResponse, next: NextFunction) => {
  if (req.path.startsWith(api.basePath)) {
    next();
    return;
  }
  const session = await api.sessions.check(req, res);
  if (session.problem !== null) {
    res.status(session.problem.status).json(session.problem);
    return;
  }
  next();
});
app.get("/reports", (_req, res) => {
  res.json({ reports: [] });
});
app.post("/reports", async (req, res) => {
  // A change on the app's own route keeps the session open.
  await api.sessions.activity(req, ["write"], res);
  res.status(201).json({ ok: true });
});

/** What this example reads of the answers: each optional, as each answer has some. */
interface Answer extends Partial<SessionStateDto> {
  /** A problem's code. */
  readonly code?: string;
  /** A wrong unlock's tries left. */
  readonly attemptsLeft?: number;
  /** A problem's detail. */
  readonly detail?: string;
}

/** Calls `route` (the API's when it starts with `/session`) as `op` on `session`. */
async function call(
  method: string,
  route: string,
  op: string,
  session: string,
  body?: unknown,
) {
  const path = route.startsWith("/session") ? `${api.basePath}${route}` : route;
  const response = await app.fetch(path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": op,
      "x-session": session,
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
step("on from the start: the host's policy, no admin has saved one");
const dave = (await call("GET", "/session", "dave", "s-dave")).body.idle;
const erin = (await call("GET", "/session", "erin", "s-erin")).body.idle;
show("dave's idle", dave);
checkEqual(
  "five minutes, locking",
  [dave?.timeoutMs, dave?.onExpire],
  [5 * MINUTE, "lock"],
);
checkEqual(
  "totp-or-password, resolved per person: dave's code, erin's password",
  [dave?.unlockWith, erin?.unlockWith],
  ["totp", "password"],
);
const above = await call("PUT", "/session-policy", "dave", "s-dave", {
  policy: {
    enabled: true,
    timeout: "45m",
    warnBefore: "1m",
    activity: ["pointer", "keyboard", "navigation", "write"],
    onExpire: "lock",
    unlockWith: "totp-or-password",
  },
  revision: null,
});
checkEqual("an admin's 45m, above maxIdle: refused", above.status, 422);

/* ------------------------------------------------------------------ */
step("the host's routes: checked, and a change there counts");
clock.advance(4 * MINUTE);
checkEqual(
  "four minutes on, GET /reports: 200",
  (await call("GET", "/reports", "dave", "s-dave")).status,
  200,
);
const checked = (await call("GET", "/session", "dave", "s-dave")).body.idle;
checkEqual(
  "a read on the app's route did not extend it: one minute left",
  checked?.remainingMs,
  MINUTE,
);
checkEqual(
  "POST /reports: 201",
  (await call("POST", "/reports", "dave", "s-dave", {})).status,
  201,
);
checkEqual(
  "the change counted: five minutes again",
  (await call("GET", "/session", "dave", "s-dave")).body.idle?.remainingMs,
  5 * MINUTE,
);

/* ------------------------------------------------------------------ */
step("locked on the app's routes too, and each opens with their own factor");
clock.advance(5 * MINUTE + SECOND);
const locked = await call("GET", "/reports", "dave", "s-dave");
checkEqual(
  "dave on /reports: 401 session_locked",
  [locked.status, locked.body.code],
  [401, "session_locked"],
);
const davePassword = await call("POST", "/session/unlock", "dave", "s-dave", {
  password: "dave-pw",
});
checkEqual(
  "dave's password, where his code is asked: a wrong try",
  [davePassword.status, davePassword.body.attemptsLeft],
  [422, 4],
);
const daveCode = await call("POST", "/session/unlock", "dave", "s-dave", {
  code: "123456",
});
checkEqual("dave's code: open", daveCode.body.idle?.state, "active");
checkEqual(
  "and /reports answers again",
  (await call("GET", "/reports", "dave", "s-dave")).status,
  200,
);
const erinLocked = await call("GET", "/reports", "erin", "s-erin");
checkEqual("erin was idle as long: locked", erinLocked.status, 401);
const erinOpen = await call("POST", "/session/unlock", "erin", "s-erin", {
  password: "erin-pw",
});
checkEqual("erin's password: open", erinOpen.body.idle?.state, "active");
check("nobody was signed out", ended.length === 0, ended);

api.close();
summary();
