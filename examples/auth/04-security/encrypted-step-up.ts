/**
 * The password of a step-up and of an unlock, encrypted. `stepUpHandler`'s
 * routes and the security API's `POST /session/unlock` (`authSessions`) carry
 * a password, so each takes an `encryptedRoute()` ahead of it, and its caller
 * encrypts those requests with `encryptedFetch()`.
 *
 * ```bash
 * bun 04-security/encrypted-step-up.ts
 * ```
 *
 * - `app.use(stepUp.basePath, open)` before
 *   `app.use(stepUp.basePath, stepUp.router)`.
 * - ``app.use(`${api.basePath}/session/unlock`, open)`` before
 *   `app.use(api.basePath, api.router)`: only the unlock is encrypted, the
 *   rest of the security API is as it was.
 * - A plain request to either is refused (`415`), and the password never
 *   crosses in plain text: the example looks at the bytes that went out.
 * - Run through the adapter's `fetch()`, with no socket; the control plane
 *   on a fake clock, better-auth on the real one.
 */
import { mountAuth } from "@bunnery/auth";
import {
  authOperator,
  authSessions,
  stepUpHandler,
} from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { generateKeyPairSync } from "node:crypto";
import { cookieOf, jsonPost, makeAuth, ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("An encrypted step-up and unlock");

const MINUTE = 60_000;
let now = Date.now();
const clock = { now: () => now, advance: (ms: number) => (now += ms) };

const keys = generateEncryptionKeys();
const decryptor = createDecryptor({ keys: keys.privateKey });
const open = encryptedRoute(decryptor);

const auth = makeAuth();
const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth);

const stepUp = stepUpHandler(auth);
app.use(stepUp.basePath, open);
app.use(stepUp.basePath, stepUp.router);

const signedUp = await app.fetch(
  "/api/auth/sign-up/email",
  jsonPost({ email: "ada@example.test", password: PASSWORD, name: "Ada" }),
);
const ada = {
  id: ((await signedUp.json()) as { user: { id: string } }).user.id,
  cookie: cookieOf(signedUp),
};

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
app.use(`${api.basePath}/session/unlock`, open);
app.use(api.basePath, api.router);

/** The bytes of every request body that went out, as text. */
const wire: string[] = [];
const send = encryptedFetch(createEncryptor({ publicKeys: keys.publicKey }), {
  fetch: async (request) => {
    wire.push(await request.clone().text());
    return await app.fetch(request);
  },
});

/** Ada's cookies, kept as a browser keeps them: the step-up sets a new session. */
const jar = new Map<string, string>(
  ada.cookie.split("; ").map((pair) => {
    const at = pair.indexOf("=");
    return [pair.slice(0, at), pair.slice(at + 1)] as [string, string];
  }),
);

/** Keeps the cookies `response` sets. */
function keep(response: Response): void {
  for (const line of response.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const at = pair.indexOf("=");
    jar.set(pair.slice(0, at).trim(), pair.slice(at + 1));
  }
}

/** The headers a browser on the app's origin sends with Ada's session. */
function headers(): Record<string, string> {
  return {
    origin: ORIGIN,
    cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
    "content-type": "application/json",
    "x-bun-security-csrf": "1",
  };
}

/** POSTs `body` to `path`, encrypted or plain; answers the status and the body. */
async function post(path: string, body: unknown, sealed: boolean) {
  const init = {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(body),
  };
  const response = sealed
    ? await send(`${ORIGIN}${path}`, init)
    : await app.fetch(`${ORIGIN}${path}`, init);
  keep(response);
  const text = await response.text();
  const parsed = (text === "" ? {} : JSON.parse(text)) as Record<
    string,
    unknown
  >;
  return { status: response.status, body: parsed };
}

/** GETs a route of the security API, plain. */
async function read(route: string) {
  const response = await app.fetch(`${ORIGIN}${api.basePath}${route}`, {
    headers: headers(),
  });
  keep(response);
  return {
    status: response.status,
    type: response.headers.get("content-type")?.split(";")[0],
    body: (await response.json()) as { code?: string },
  };
}

/* ------------------------------------------------------------------ */
step("The step-up's password, encrypted");

const plainStepUp = await post(
  `${stepUp.basePath}/password`,
  { password: PASSWORD },
  false,
);
checkEqual("plain: refused", plainStepUp.status, 415);
const sealedStepUp = await post(
  `${stepUp.basePath}/password`,
  { password: PASSWORD },
  true,
);
checkEqual(
  "encrypted: the step-up is done",
  [sealedStepUp.status, sealedStepUp.body.ok],
  [200, true],
);
check(
  "the password did not cross in plain text",
  wire.length === 1 && !wire[0]?.includes(PASSWORD),
  wire,
);

/* ------------------------------------------------------------------ */
step("The unlock's password, encrypted");

const policy = (await read("/session-policy")).body as {
  revision?: number | null;
};
const saved = await app.fetch(`${ORIGIN}${api.basePath}/session-policy`, {
  method: "PUT",
  headers: headers(),
  body: JSON.stringify({
    policy: {
      enabled: true,
      timeout: "2m",
      warnBefore: "30s",
      activity: ["pointer", "keyboard", "navigation", "write"],
      onExpire: "lock",
      unlockWith: "password",
    },
    revision: policy.revision ?? null,
  }),
});
checkEqual(
  "Ada sets the idle timeout to lock after two minutes",
  saved.status,
  200,
);
// The UI asks about its session, as the security UI does: a session whose
// browser never asked is signed out at the end instead of locked.
checkEqual("GET /session: it locks", (await read("/session")).status, 200);
clock.advance(2 * MINUTE + 1_000);
const locked = await read("/meta");
checkEqual(
  "idle two minutes: the screen is locked",
  [locked.status, locked.body.code],
  [401, "session_locked"],
);

const plainUnlock = await post(
  `${api.basePath}/session/unlock`,
  { password: PASSWORD },
  false,
);
checkEqual("a plain unlock: refused", plainUnlock.status, 415);
const wrongUnlock = await post(
  `${api.basePath}/session/unlock`,
  { password: "not the password" },
  true,
);
checkEqual(
  "an encrypted wrong password: 422 unlock_failed",
  [wrongUnlock.status, wrongUnlock.body.code],
  [422, "unlock_failed"],
);
const unlocked = await post(
  `${api.basePath}/session/unlock`,
  { password: PASSWORD },
  true,
);
checkEqual(
  "the encrypted right one: open again",
  [
    unlocked.status,
    (unlocked.body.idle as { state?: string } | undefined)?.state,
  ],
  [200, "active"],
);
const after = await read("/meta");
checkEqual(
  "the rest of the security API is not encrypted: GET /meta answers plain JSON",
  [after.status, after.type],
  [200, "application/json"],
);
check(
  "no password crossed in plain text",
  wire.length === 3 &&
    wire.every(
      (body) => !body.includes(PASSWORD) && !body.includes("not the password"),
    ),
  wire,
);

summary();
