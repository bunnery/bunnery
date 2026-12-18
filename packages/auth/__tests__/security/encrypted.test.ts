/**
 * @bunnery/security's login defences, the step-up handler and the idle
 * timeout's unlock, with their requests encrypted by @bunnery/encryption's
 * `encryptedRoute()`.
 *
 * `authSignInProfiles`' `identify()` reads the attempted username from the
 * body. Run by `installSecurity`'s route stage ahead of an `encryptedRoute()`
 * (in `mountAuth`'s `before`), it reads ciphertext and finds none, so a limit
 * keyed on the username never counts: `mountAuth` then warns, once. With
 * `encryptedRoute()` registered on the base path before `installSecurity()`,
 * the route stage reads the opened body and the limit counts, while the
 * early stage's address limits still refuse a request before it is opened.
 */
import { Buffer } from "node:buffer";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, createTestLogger } from "@bunnery/common";
import type { ReplayStore } from "@bunnery/encryption/http";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import type { SecurityIdentity, SecurityPolicy } from "@bunnery/security";
import { createSecurity } from "@bunnery/security";
import { createSecurityApi } from "@bunnery/security/control";
import { installSecurity } from "@bunnery/security/http";
import { memoryStore } from "@bunnery/security/store";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { twoFactor } from "better-auth/plugins";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "../../lib";
import {
  authOperator,
  authSessions,
  authSignInProfiles,
  sessionFactors,
  stepUpHandler,
} from "../../lib/security";
import { browserOn, decryptorOf } from "../encryption";
import { nextEmail, ORIGIN, PASSWORD, warningsIn } from "../helpers";
import type { Tables } from "./fixtures";
import { makeAuthWithDb } from "./fixtures";

// Every case signs up through better-auth, whose scrypt hashing is CPU-bound.
setDefaultTimeout(30_000);

/** A secret of the length `createSecurity` asks for. */
const SECRET = "a-test-secret-of-at-least-thirty-two-bytes";

/** Two sign-ins a day per address and attempted account, on `login` routes. */
const PER_ACCOUNT: SecurityPolicy = {
  limits: [
    {
      id: "test.login-account",
      limit: 2,
      window: "1d",
      key: ["ip", "username"],
      profile: "login",
    },
  ],
};

/** Two requests a day per address, on any route: the early stage's. */
const PER_ADDRESS: SecurityPolicy = {
  limits: [{ id: "test.address", limit: 2, window: "1d", key: ["ip"] }],
};

/** A replay store that counts the requests opened (one claim each). */
function countingStore(): ReplayStore & { claims: number } {
  const store = memoryReplayStore();
  const counted = {
    claims: 0,
    claim: (id: string, ttlMs: number) => {
      counted.claims += 1;
      return store.claim(id, ttlMs);
    },
  };
  return counted;
}

/**
 * better-auth under @bunnery/security with the sign-in profiles, its requests
 * encrypted as `order` says: `"plain"` not at all, `"before"` by mountAuth's
 * `before` (after the route stage), `"first"` by an `encryptedRoute()`
 * registered on the base path before `installSecurity()`.
 */
async function host(
  order: "plain" | "before" | "first",
  policy: SecurityPolicy = PER_ACCOUNT,
) {
  const { auth } = makeAuthWithDb();
  const signIn = authSignInProfiles(auth);
  const identities: (SecurityIdentity | undefined)[] = [];
  const security = createSecurity<BunRequest>({
    policy,
    secret: SECRET,
    logger: () => {},
    identify: async (req) => {
      const found = await signIn.identify(req);
      identities.push(found);
      return found;
    },
  });
  const { logger, events } = createTestLogger();
  const app = new BunHttpAdapter(0, { logger });
  const store = countingStore();
  const open = encryptedRoute(decryptorOf(), { replay: { store } });
  if (order === "first") app.use("/api/auth", open);
  await installSecurity(app, security, { logger: () => {} });
  app.use(signIn.router);
  mountAuth(app, auth, order === "before" ? { before: [open] } : {});
  const browser = browserOn(app);
  const send = (method: string, path: string, body?: unknown) =>
    order === "plain"
      ? browser.plain(method, path, body)
      : browser.secure(method, path, body);
  /** A user signed up: their e-mail address. */
  const signUp = async (name: string) => {
    const email = nextEmail();
    const up = await send("POST", "/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name,
    });
    if (up.status !== 200) throw new Error(`sign-up: ${up.status}`);
    browser.jar.clear();
    return email;
  };
  /** A sign-in. */
  const attempt = (email: string, password: string) =>
    send("POST", "/api/auth/sign-in/email", { email, password });
  return { app, events, identities, store, signUp, attempt };
}

describe("authSignInProfiles with encrypted sign-ins", () => {
  it("control, in plain text: the third wrong password for one account is refused", async () => {
    const h = await host("plain");
    const alice = await h.signUp("Alice");
    const statuses = [];
    for (let i = 0; i < 3; i++)
      statuses.push((await h.attempt(alice, "wrong")).status);
    expect(statuses).toEqual([401, 401, 429]);
    expect(h.identities).toContainEqual({ username: alice });
  });

  it("encryptedRoute() in mountAuth's before: identify() reads ciphertext, the limit never counts, and mountAuth warns once", async () => {
    const h = await host("before");
    const alice = await h.signUp("Alice");
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await h.attempt(alice, "wrong"));
    // better-auth answered every guess: the per-account limit did not count.
    expect(answers.map(({ status, encrypted }) => [status, encrypted])).toEqual(
      Array.from({ length: 4 }, () => [401, true]),
    );
    expect(h.identities).not.toContainEqual({ username: alice });
    expect(
      warningsIn(h.events).filter((kind) => kind === "sealed-sign-in"),
    ).toEqual(["sealed-sign-in"]);
    const event = h.events.find(
      (found) => found.fields?.warning === "sealed-sign-in",
    )!;
    expect(event.message).toBe(
      "@bunnery/auth: authSignInProfiles' identify() read /api/auth/sign-in/email while its body was still encrypted, so it found no username, and @bunnery/security's limits keyed on one (attempts per account, credential stuffing, password spraying) did not count the attempt. Open the request before @bunnery/security's route stage reads it: register encryptedRoute() on better-auth's base path before installSecurity(), not in mountAuth's before.",
    );
  });

  it("encryptedRoute() on the base path before installSecurity(): identify() reads the opened body, the limit counts, and nothing is warned", async () => {
    const h = await host("first");
    const alice = await h.signUp("Alice");
    const bob = await h.signUp("Bob");
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await h.attempt(alice, "wrong"));
    expect(answers.map(({ status }) => status)).toEqual([401, 401, 429]);
    // The request was opened, so the refusal is encrypted as well.
    expect(answers[2]!.encrypted).toBe(true);
    expect(h.identities).toContainEqual({ username: alice });
    // Another account has its own count.
    const ok = await h.attempt(bob, PASSWORD);
    expect([ok.status, ok.encrypted]).toEqual([200, true]);
    expect(warningsIn(h.events)).not.toContain("sealed-sign-in");
  });

  it("the early stage's address limits still refuse before a request is opened", async () => {
    const h = await host("first", PER_ADDRESS);
    const alice = await h.signUp("Alice"); // 1
    const first = await h.attempt(alice, PASSWORD); // 2
    expect([first.status, first.encrypted]).toEqual([200, true]);
    const refused = await h.attempt(alice, PASSWORD); // 3: over the limit
    expect([refused.status, refused.encrypted]).toEqual([429, false]);
    // Opened twice (the sign-up and the first sign-in), never the third.
    expect(h.store.claims).toBe(2);
  });
});

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) for an `otpauth://` URI's secret. */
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

/** better-auth with two-factor and the factors plugin, every request to it encrypted. */
function twoFactorHost(
  db: Tables = {
    user: [],
    session: [],
    account: [],
    verification: [],
    rateLimit: [],
    twoFactor: [],
  },
) {
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    plugins: [twoFactor(), sessionFactors()],
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  const open = encryptedRoute(decryptorOf());
  mountAuth(app, auth, { warn: false, before: [open] });
  const browser = browserOn(app);
  /** A user with TOTP on, signed in: the TOTP URI. */
  const signUpWithTotp = async () => {
    const email = nextEmail();
    const up = await browser.secure("POST", "/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
    });
    if (up.status !== 200) throw new Error(`sign-up: ${up.status}`);
    const enabled = await browser.secure(
      "POST",
      "/api/auth/two-factor/enable",
      {
        password: PASSWORD,
      },
    );
    const uri = String(enabled.json.totpURI);
    const verified = await browser.secure(
      "POST",
      "/api/auth/two-factor/verify-totp",
      { code: totp(uri) },
    );
    if (verified.status !== 200)
      throw new Error(`verify-totp: ${verified.status}`);
    return uri;
  };
  return { auth, app, open, browser, signUpWithTotp };
}

describe("stepUpHandler behind encryptedRoute()", () => {
  it("takes the password and the code encrypted, and refuses them in plain text (415)", async () => {
    const h = twoFactorHost();
    const stepUp = stepUpHandler(h.auth);
    h.app.use(stepUp.basePath, h.open);
    h.app.use(stepUp.basePath, stepUp.router);
    const uri = await h.signUpWithTotp();

    const plain = await h.browser.plain("POST", `${stepUp.basePath}/password`, {
      password: PASSWORD,
    });
    expect([plain.status, plain.json.code]).toEqual([
      415,
      "ENCRYPTION_REQUIRED",
    ]);

    const password = await h.browser.secure(
      "POST",
      `${stepUp.basePath}/password`,
      { password: PASSWORD },
    );
    expect([password.status, password.encrypted, password.json]).toEqual([
      200,
      true,
      { next: "totp", methods: ["totp"] },
    ]);
    const code = await h.browser.secure("POST", `${stepUp.basePath}/totp`, {
      code: totp(uri),
    });
    expect([code.status, code.encrypted]).toEqual([200, true]);
    expect(code.setCookies.join("\n")).toContain("better-auth.session_token=");
  });
});

const MINUTE = 60_000;
const API = "/admin/security-api";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

describe("authSessions' unlock behind encryptedRoute()", () => {
  it("opens a locked screen with an encrypted password, and refuses it in plain text (415)", async () => {
    const h = twoFactorHost();
    let now = Date.now();
    const api = createSecurityApi({
      store: memoryStore({ now: () => now }),
      now: () => now,
      authenticate: authOperator(h.auth),
      authorize: () => true,
      allowWithoutStepUp: true,
      sessions: { ...authSessions(h.auth), maxIdle: "15m" },
      bans: { apiKeys: false, users: false },
      signing: { keyId: "k", sign: () => new Uint8Array(64) },
      audit: {
        signing: {
          keyId: "ak",
          privateKey: generateKeyPairSync("ed25519").privateKey,
        },
        allowNoExternalCheckpoints: true,
      },
      basePath: API,
    });
    closers.push(() => void api.close());
    h.app.use(`${API}/session/unlock`, h.open);
    h.app.use(api.basePath, api.router);
    await h.signUpWithTotp();
    const csrf = { "x-bun-security-csrf": "1" };
    const saved = await h.browser.plain(
      "PUT",
      `${API}/session-policy`,
      {
        policy: {
          enabled: true,
          timeout: "1m",
          warnBefore: "10s",
          activity: ["pointer", "keyboard", "navigation", "write"],
          onExpire: "lock",
          unlockWith: "password",
        },
        revision: null,
      },
      csrf,
    );
    expect(saved.status).toBe(200);
    await h.browser.plain("GET", `${API}/session`, undefined, csrf);
    now += 2 * MINUTE;
    const locked = await h.browser.plain(
      "GET",
      `${API}/services`,
      undefined,
      csrf,
    );
    expect([locked.status, locked.json.code]).toEqual([401, "session_locked"]);

    const plain = await h.browser.plain(
      "POST",
      `${API}/session/unlock`,
      { password: PASSWORD },
      csrf,
    );
    expect([plain.status, plain.json.code]).toEqual([
      415,
      "ENCRYPTION_REQUIRED",
    ]);
    const wrong = await h.browser.secure(
      "POST",
      `${API}/session/unlock`,
      { password: "not this one!" },
      csrf,
    );
    expect([wrong.status, wrong.encrypted, wrong.json.code]).toEqual([
      422,
      true,
      "unlock_failed",
    ]);
    const opened = await h.browser.secure(
      "POST",
      `${API}/session/unlock`,
      { password: PASSWORD },
      csrf,
    );
    expect([opened.status, opened.encrypted]).toEqual([200, true]);
    const services = await h.browser.plain(
      "GET",
      `${API}/services`,
      undefined,
      csrf,
    );
    expect(services.status).toBe(200);
  });
});
