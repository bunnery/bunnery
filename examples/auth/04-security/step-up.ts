/**
 * `stepUpHandler(auth)`: the routes a step-up page calls, with better-auth's
 * two-factor plugin on, so a guarded change on bun-security's control plane
 * goes ahead after the operator confirms their password and a TOTP code,
 * without the tab they work in being signed out on the way. Run through the
 * adapter's `fetch()`, with no socket; one cookie jar plays the browser,
 * which a step-up popup shares with the tab.
 *
 * ```bash
 * bun 04-security/step-up.ts
 * ```
 *
 * - `sessionStepUp(auth, { maxAge, factors, challenge: "/security/step-up" })`:
 *   `challenge` is a plain URL, the page bun-ui's security UI serves over
 *   these routes. An aged session's change is answered
 *   `401 step_up_required` with it.
 * - `POST /api/auth-step-up/password` `{ password }`: the session's own
 *   e-mail address, and none of the session's cookies forwarded, so the tab
 *   is still signed in while the code is due.
 * - `POST /api/auth-step-up/totp` `{ code }`: verified without the session's
 *   cookies, so better-auth makes a new session (`password` and `totp`,
 *   recorded by `sessionFactors()`); its cookie replaces the old one, the old
 *   session is revoked, and the change goes ahead.
 */
import { Buffer } from "node:buffer";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { mountAuth } from "@kingsleyweb/bun-auth";
import {
  authOperator,
  sessionFactors,
  sessionStepUp,
  stepUpHandler,
} from "@kingsleyweb/bun-auth/security";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { twoFactor } from "better-auth/plugins";
import { ORIGIN, PASSWORD, sharedOptions } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("stepUpHandler: a step-up with a password and a TOTP code");

/** better-auth's tables, kept here so the example can age a session. */
const db: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
  twoFactor: [],
};
const auth = betterAuth({
  ...sharedOptions(memoryAdapter(db)),
  plugins: [twoFactor(), sessionFactors()],
});

/** The page the security UI serves for a step-up (`ui.stepUpUrl`). */
const STEP_UP_PAGE = "/security/step-up";

const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth);
const stepUp = stepUpHandler(auth);
app.use(stepUp.basePath, stepUp.router);

/** The current code of an `otpauth://` URI (RFC 6238: SHA-1, 6 digits, 30 s), as an authenticator app shows it. */
function totp(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret") ?? "";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/=+$/, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(
    6,
    "0",
  );
}

/** The browser's cookies: what the tab and its step-up popup share. */
const jar = new Map<string, string>();

/** The `Cookie` header the jar sends. */
function cookies(): string {
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

/** Sends a request as the browser does, keeping the cookies it is given. */
async function browse(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  // Addressed at the origin better-auth is configured for, as a browser on
  // it would be: bun-security's CSRF check matches Origin against the host.
  const response = await app.fetch(`${ORIGIN}${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      cookie: cookies(),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  for (const line of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = line.split(";");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at).trim();
    const value = pair.slice(at + 1);
    if (value === "" || attributes.some((a) => /max-age=0\b/i.test(a)))
      jar.delete(name);
    else jar.set(name, value);
  }
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

/* ------------------------------------------------------------------ */
step("an operator with two-factor on, signed in with a password and a code");
const email = "olu@example.test";
const up = await browse("POST", "/api/auth/sign-up/email", {
  email,
  password: PASSWORD,
  name: "Olu Owner",
});
const ownerId = String((up.body.user as { id: string }).id);
const enabled = await browse("POST", "/api/auth/two-factor/enable", {
  password: PASSWORD,
});
const uri = String(enabled.body.totpURI);
checkEqual(
  "TOTP turned on",
  (
    await browse("POST", "/api/auth/two-factor/verify-totp", {
      code: totp(uri),
    })
  ).status,
  200,
);

const api = createSecurityApi({
  store: memoryStore(),
  authenticate: authOperator(auth),
  owners: [ownerId],
  stepUp: sessionStepUp(auth, {
    maxAge: "10m",
    factors: [["password", "totp"]],
    challenge: STEP_UP_PAGE,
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

/** Calls the control plane as the tab does. */
function call(method: string, route: string, body?: unknown) {
  return browse(
    method,
    `${api.basePath}${route}`,
    body,
    // Every mutation carries the CSRF header (any value).
    { "x-bun-security-csrf": "1", "content-type": "application/json" },
  );
}

/** Drafts a policy and publishes it: the guarded change. */
async function publish() {
  const head = (await call("GET", "/policies/global")).body as {
    head?: { id: string };
  };
  await call("PUT", "/policies/global/draft", {
    policy: { limits: [] },
    revision: null,
  });
  return call("POST", "/policies/global/publish", {
    expectedHead: head.head?.id ?? null,
  });
}

/* ------------------------------------------------------------------ */
step("an aged session: the change asks for a step-up at the page's URL");
// As if the operator signed in eleven minutes ago.
for (const session of db.session ?? []) {
  const created = session.createdAt;
  const at = created instanceof Date ? created.getTime() : Date.now();
  session.createdAt = new Date(at - 11 * 60_000);
}
const oldCookie = cookies();
const stale = await publish();
show("publish on the aged session", stale);
checkEqual("401 step_up_required", stale.body.code, "step_up_required");
checkEqual(
  "the challenge is the page's URL",
  stale.body.stepUpUrl,
  STEP_UP_PAGE,
);

/* ------------------------------------------------------------------ */
step("the popup: who is stepping up, then the password");
const state = await browse("GET", `${stepUp.basePath}/state`);
show("GET /state", state.body);
checkEqual(
  "the signed-in operator",
  (state.body.user as { email: string }).email,
  email,
);
checkEqual("TOTP to come", state.body.methods, ["totp"]);

const wrongPassword = await browse("POST", `${stepUp.basePath}/password`, {
  password: "not the password",
});
checkEqual(
  "a wrong password: INVALID_CREDENTIALS",
  wrongPassword.body.code,
  "INVALID_CREDENTIALS",
);
const password = await browse("POST", `${stepUp.basePath}/password`, {
  password: PASSWORD,
});
show("POST /password", password.body);
checkEqual("the code is next", password.body.next, "totp");
checkEqual(
  "the tab is still signed in while the code is due",
  (await call("GET", "/meta")).status,
  200,
);

/* ------------------------------------------------------------------ */
step("the code: a new session, and the change goes ahead");
const code = await browse("POST", `${stepUp.basePath}/totp`, {
  code: totp(uri),
});
show("POST /totp", code.body);
checkEqual("confirmed", code.body.ok, true);
const fresh = await publish();
show("publish after the step-up", fresh.status);
checkEqual("published", fresh.status, 200);

// Negative control: the replaced cookie belonged to the old session, which
// the step-up revoked, so a copy of it no longer signs anyone in.
const replay = await app.fetch(`${ORIGIN}${api.basePath}/meta`, {
  headers: { cookie: oldCookie },
});
check(
  "the old session's cookie is revoked",
  replay.status === 401,
  replay.status,
);

summary();
