/**
 * `authSessions` (`docs/plans/bun-security/idle-timeout.md` §5, PR-IT3) as
 * `createSecurityApi`'s `sessions`, over a real `betterAuth()` with
 * `twoFactor()` mounted beside it and driven by a cookie jar: an operator the
 * idle timeout signs out loses their better-auth session and its cookies
 * (with the cookie cache on, so no sign-in loop), `factors` reads the
 * account, and `verify` checks a password and a code on the session without
 * making a new one. The security API runs on a fake clock; better-auth on
 * the real one.
 */
import { Buffer } from "node:buffer";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter, ConfigError } from "@kingsleyweb/bun-common";
import type { OperatorSessionsOptions } from "@kingsleyweb/bun-security/control";
import type { SessionPolicy } from "@kingsleyweb/bun-security/control/contract";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import { sessionsOf } from "@kingsleyweb/bun-security/lib/control/sessions.ts";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { twoFactor } from "better-auth/plugins";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "../../lib";
import type { AuthSessions } from "../../lib/security";
import { authOperator, authSessions } from "../../lib/security";
import { nextEmail, ORIGIN, PASSWORD } from "../helpers";
import type { Tables } from "./fixtures";

// Every case signs up through better-auth, whose scrypt hashing is CPU-bound.
setDefaultTimeout(30_000);

const MINUTE = 60_000;
const API = "/admin/security-api";
const SESSION_TOKEN = "better-auth.session_token";
const SESSION_DATA = "better-auth.session_data";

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

/** A code that is not the current one. */
function wrong(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

/** The names of the cookies `lines` clear (`Max-Age=0`). */
function cleared(lines: readonly string[]): string[] {
  return lines
    .filter((line) => /;\s*max-age=0\s*(?:;|$)/i.test(line))
    .map((line) => line.slice(0, line.indexOf("=")))
    .sort();
}

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/** better-auth with two-factor, mounted beside a security API whose idle timeout is `maxIdle`. */
function host(
  options: {
    session?: BetterAuthOptions["session"];
    /** The ceiling; `"1m"`, so the timeout is on from the start. */
    maxIdle?: string;
  } = {},
) {
  const db: Tables = {
    user: [],
    session: [],
    account: [],
    verification: [],
    rateLimit: [],
    twoFactor: [],
  };
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    ...(options.session === undefined ? {} : { session: options.session }),
    // OTP by e-mail is on too, so two-factor can be on without TOTP.
    plugins: [twoFactor({ otpOptions: { sendOTP: async () => {} } })],
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  mountAuth(app, auth, { warn: false });
  let now = Date.now();
  const clock = { now: () => now, advance: (ms: number) => (now += ms) };
  const hooks = authSessions(auth);
  /** Every call the API made to `end`, and whether it had a request. */
  const ends: { sessionId: string | undefined; exchange: boolean }[] = [];
  const sessions: OperatorSessionsOptions = {
    ...hooks,
    end: async (operator, exchange) => {
      ends.push({
        sessionId: operator.sessionId,
        exchange: exchange !== undefined,
      });
      await hooks.end(operator, exchange);
    },
    maxIdle: options.maxIdle ?? "1m",
  };
  const api = createSecurityApi({
    store: memoryStore({ now: clock.now }),
    now: clock.now,
    authenticate: authOperator(auth),
    authorize: () => true,
    allowWithoutStepUp: true,
    sessions,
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
  app.use(api.basePath, api.router);

  // Probes calling the hooks directly, with the request's operator.
  const operatorOf = authOperator(auth);
  app.post("/probe/verify", async (req: BunRequest, res) => {
    await req.ready();
    const operator = await operatorOf(req);
    const body = req.body as {
      password?: string;
      code?: string;
      as?: string;
      realActor?: boolean;
    };
    const as =
      body.as === undefined || operator === null
        ? operator
        : { id: body.as, sessionId: operator.sessionId };
    if (as === null) return void res.status(401).send("");
    res.json({
      ok: await hooks.verify(
        req,
        body.realActor === true ? { ...as, realActor: { id: "admin" } } : as,
        {
          ...(body.password === undefined ? {} : { password: body.password }),
          ...(body.code === undefined ? {} : { code: body.code }),
        },
      ),
    });
  });
  app.post("/probe/end", async (req: BunRequest, res) => {
    await req.ready();
    const { id, sessionId } = req.body as { id: string; sessionId: string };
    await hooks.end({ id, sessionId }, { req, res });
    res.status(204).send("");
  });

  /** A browser: a cookie jar, and requests through the adapter. */
  function browser() {
    const jar = new Map<string, string>();
    const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const send = async (method: string, path: string, body?: unknown) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const response = await app.fetch(path, {
        method,
        headers: {
          origin: ORIGIN,
          "x-bun-security-csrf": "1",
          cookie: cookie(),
          ...(text === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(text === undefined ? {} : { body: text }),
      });
      const setCookies = response.headers.getSetCookie();
      for (const header of setCookies) {
        const [pair = "", ...attributes] = header.split(";");
        const at = pair.indexOf("=");
        const name = pair.slice(0, at).trim();
        const value = pair.slice(at + 1);
        if (
          value === "" ||
          attributes.some((a) => /^\s*max-age=0\s*$/i.test(a))
        )
          jar.delete(name);
        else jar.set(name, value);
      }
      const raw = await response.text();
      let json: Record<string, unknown> = {};
      try {
        // better-auth answers `null` for no session.
        json = (JSON.parse(raw) ?? {}) as Record<string, unknown>;
      } catch {
        // An empty body.
      }
      return { status: response.status, json, setCookies };
    };
    return {
      jar,
      cookie,
      send,
      auth: (path: string, body: unknown = {}) =>
        send("POST", `/api/auth${path}`, body),
      api: (method: string, path: string, body?: unknown) =>
        send(method, `${API}${path}`, body),
      verify: (given: Record<string, unknown>) =>
        send("POST", "/probe/verify", given),
    };
  }
  type Browser = ReturnType<typeof browser>;

  /** A user signed up and signed in in a browser of their own. */
  async function signUp() {
    const b = browser();
    const email = nextEmail();
    const r = await b.auth("/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
    });
    if (r.status !== 200) throw new Error(`sign-up: ${r.status}`);
    const id = String((r.json.user as { id: string }).id);
    return { b, email, id, sessionId: await sessionIdOf(b) };
  }

  /** A user with an authenticator set up but not verified: its URI. */
  async function signUpEnrolling() {
    const user = await signUp();
    const r = await user.b.auth("/two-factor/enable", { password: PASSWORD });
    return { ...user, uri: String(r.json.totpURI) };
  }

  /** A user with TOTP on and verified (the session rotates): its URI. */
  async function signUpWithTotp() {
    const user = await signUpEnrolling();
    const v = await user.b.auth("/two-factor/verify-totp", {
      code: totp(user.uri),
    });
    if (v.status !== 200) throw new Error(`enable verify: ${v.status}`);
    return { ...user, sessionId: await sessionIdOf(user.b) };
  }

  /** The browser's session id, as better-auth's database has it; `null` without one. */
  async function sessionIdOf(b: Browser): Promise<string | null> {
    const found = await auth.api.getSession({
      headers: new Headers({ cookie: b.cookie() }),
      query: { disableCookieCache: true },
    });
    return found === null ? null : found.session.id;
  }

  /** Whether better-auth answers the browser's cookies with a session (its cookie cache included). */
  async function signedIn(b: Browser): Promise<boolean> {
    const r = await b.send("GET", "/api/auth/get-session");
    return r.status === 200 && r.json.session !== undefined;
  }

  /** The stored session rows' ids. */
  const rows = () => (db.session ?? []).map((row) => String(row.id));

  return {
    auth,
    app,
    api,
    db,
    clock,
    hooks,
    ends,
    rows,
    browser,
    signUp,
    signUpEnrolling,
    signUpWithTotp,
    sessionIdOf,
    signedIn,
    sweep: async () => await sessionsOf(api.plane)!.sweep(),
  };
}

describe("authSessions", () => {
  it("is createSecurityApi's sessions as it is, and refuses a value that is not better-auth", () => {
    const { auth } = host();
    const named: AuthSessions = authSessions(auth);
    const hooks: Omit<OperatorSessionsOptions, "maxIdle"> = named;
    expect(Object.keys(hooks).sort()).toEqual(["end", "factors", "verify"]);
    expect(() => authSessions({} as never)).toThrow(ConfigError);
  });
});

describe("end", () => {
  it("signs an operator out of the app when their time is up on a request: the session is deleted and its cookies cleared", async () => {
    const h = host();
    const user = await h.signUp();
    expect((await user.b.api("GET", "/session")).status).toBe(200);
    h.clock.advance(2 * MINUTE);
    const refused = await user.b.api("GET", "/services");
    expect(refused.status).toBe(401);
    expect(refused.json.code).toBe("session_expired");
    expect(h.ends).toEqual([{ sessionId: user.sessionId!, exchange: true }]);
    // better-auth's own /sign-out cleared the cookies on the refusal.
    expect(cleared(refused.setCookies)).toContain(SESSION_TOKEN);
    expect(user.b.jar.has(SESSION_TOKEN)).toBe(false);
    expect(h.rows()).not.toContain(user.sessionId!);
    expect(await h.signedIn(user.b)).toBe(false);
  });

  it("with better-auth's cookie cache on, clears the cached session too, so a sign-in page does not send the person back (no loop)", async () => {
    const h = host({
      session: { cookieCache: { enabled: true, maxAge: 300 } },
    });
    const user = await h.signUp();
    expect(user.b.jar.has(SESSION_DATA)).toBe(true);
    await user.b.api("GET", "/session");
    h.clock.advance(2 * MINUTE);
    const refused = await user.b.api("GET", "/services");
    expect(refused.json.code).toBe("session_expired");
    expect(cleared(refused.setCookies)).toEqual(
      expect.arrayContaining([SESSION_DATA, SESSION_TOKEN]),
    );
    expect(await h.signedIn(user.b)).toBe(false);
    expect(h.rows()).not.toContain(user.sessionId!);
  });

  it("negative control: deleting the session alone leaves the cookie cache answering it", async () => {
    const h = host({
      session: { cookieCache: { enabled: true, maxAge: 300 } },
    });
    const user = await h.signUp();
    await h.hooks.end({ id: user.id, sessionId: user.sessionId! });
    expect(h.rows()).not.toContain(user.sessionId!);
    // What a sign-in page would see: still signed in, so it sends them back.
    expect(await h.signedIn(user.b)).toBe(true);
  });

  it("ends a session the 10 s pass finds, with no request: deleted, and refused afterwards", async () => {
    const h = host();
    const user = await h.signUp();
    const other = await h.signUp();
    await user.b.api("GET", "/session");
    h.clock.advance(2 * MINUTE);
    await h.sweep();
    expect(h.ends).toEqual([{ sessionId: user.sessionId!, exchange: false }]);
    expect(h.rows()).not.toContain(user.sessionId!);
    expect(h.rows()).toContain(other.sessionId!);
    expect(await h.signedIn(user.b)).toBe(false);
    expect((await user.b.api("GET", "/services")).status).toBe(401);
  });

  it("signs out on Sign out now (POST /session/end): 204, the session deleted and its cookies cleared", async () => {
    const h = host();
    const user = await h.signUp();
    await user.b.api("GET", "/session");
    const out = await user.b.api("POST", "/session/end");
    expect(out.status).toBe(204);
    expect(cleared(out.setCookies)).toContain(SESSION_TOKEN);
    expect(h.rows()).not.toContain(user.sessionId!);
    expect(await h.signedIn(user.b)).toBe(false);
  });

  it("never clears the cookies of a request carrying another person's session, and is quiet about a session already gone", async () => {
    const h = host();
    const ann = await h.signUp();
    const bob = await h.signUp();
    // Bob's request asks to end Ann's session.
    const r = await bob.b.send("POST", "/probe/end", {
      id: ann.id,
      sessionId: ann.sessionId,
    });
    expect(r.status).toBe(204);
    expect(r.setCookies).toEqual([]);
    expect(h.rows()).not.toContain(ann.sessionId!);
    expect(h.rows()).toContain(bob.sessionId!);
    expect(await h.signedIn(bob.b)).toBe(true);
    // Again, now that it is gone.
    await h.hooks.end({ id: ann.id, sessionId: ann.sessionId! });
    // Another user's id with Ann's session id finds nothing of Bob's.
    await h.hooks.end({ id: ann.id, sessionId: bob.sessionId! });
    expect(h.rows()).toContain(bob.sessionId!);
  });
});

describe("factors", () => {
  it("a password; an authenticator only once verified; nothing for someone acting through the session", async () => {
    const h = host();
    const plain = await h.signUp();
    expect(await h.hooks.factors({ id: plain.id })).toEqual(["password"]);
    const enrolling = await h.signUpEnrolling();
    expect(await h.hooks.factors({ id: enrolling.id })).toEqual(["password"]);
    const verified = await h.signUpWithTotp();
    expect(await h.hooks.factors({ id: verified.id })).toEqual([
      "password",
      "totp",
    ]);
    expect(
      await h.hooks.factors({ id: verified.id, realActor: { id: "admin" } }),
    ).toEqual([]);
    expect(await h.hooks.factors({ id: "nobody" })).toEqual([]);
    // Two-factor turned off for the account (an admin tool clearing the
    // flag) while its authenticator's row is left behind.
    const user = h.db.user?.find((u) => u.id === verified.id);
    user!.twoFactorEnabled = false;
    expect(await h.hooks.factors({ id: verified.id })).toEqual(["password"]);
  });

  it("no password for an account without one (a social sign-in)", async () => {
    const h = host();
    const user = await h.signUp();
    for (const account of h.db.account ?? []) {
      if (account.userId === user.id) {
        account.providerId = "github";
        account.password = null;
      }
    }
    expect(await h.hooks.factors({ id: user.id })).toEqual([]);
  });
});

describe("verify", () => {
  it("a password, a code, or both, on the request's own session; making no new session", async () => {
    const h = host();
    const user = await h.signUpWithTotp();
    const before = h.rows();
    const code = totp(user.uri);
    expect((await user.b.verify({ password: PASSWORD })).json.ok).toBe(true);
    expect((await user.b.verify({ password: "not this one!" })).json.ok).toBe(
      false,
    );
    expect((await user.b.verify({ code })).json.ok).toBe(true);
    expect((await user.b.verify({ code: wrong(code) })).json.ok).toBe(false);
    expect((await user.b.verify({ password: PASSWORD, code })).json.ok).toBe(
      true,
    );
    expect(
      (await user.b.verify({ password: PASSWORD, code: wrong(code) })).json.ok,
    ).toBe(false);
    expect(
      (await user.b.verify({ password: "not this one!", code })).json.ok,
    ).toBe(false);
    expect((await user.b.verify({})).json.ok).toBe(false);
    expect(h.rows()).toEqual(before);
    expect(await h.sessionIdOf(user.b)).toBe(user.sessionId);
  });

  it("refuses a code for an authenticator not yet verified, and leaves it unverified", async () => {
    const h = host();
    const user = await h.signUpEnrolling();
    const row = () => (h.db.twoFactor ?? []).find((r) => r.userId === user.id);
    expect(row()?.verified).toBe(false);
    expect((await user.b.verify({ code: totp(user.uri) })).json.ok).toBe(false);
    expect(row()?.verified).toBe(false);
    expect(h.db.user?.find((u) => u.id === user.id)?.twoFactorEnabled).not.toBe(
      true,
    );
    // Negative control: better-auth's verify-totp would have finished
    // setting it up with that code, and rotated the session.
    await h.auth.api.verifyTOTP({
      body: { code: totp(user.uri) },
      headers: new Headers({ cookie: user.b.cookie() }),
    });
    expect(row()?.verified).toBe(true);
  });

  it("refuses a code for an authenticator left unverified while e-mail codes turned two-factor on", async () => {
    const h = host();
    const user = await h.signUpEnrolling();
    const otp = await user.b.auth("/two-factor/enable", {
      password: PASSWORD,
      method: "otp",
    });
    expect(otp.status).toBe(200);
    const row = () => (h.db.twoFactor ?? []).find((r) => r.userId === user.id);
    expect(h.db.user?.find((u) => u.id === user.id)?.twoFactorEnabled).toBe(
      true,
    );
    expect(row()?.verified).toBe(false);
    expect(await h.hooks.factors({ id: user.id })).toEqual(["password"]);
    expect((await user.b.verify({ code: totp(user.uri) })).json.ok).toBe(false);
    expect(row()?.verified).toBe(false);
    // Negative control: better-auth's verify-totp verifies it on that code.
    await h.auth.api.verifyTOTP({
      body: { code: totp(user.uri) },
      headers: new Headers({ cookie: user.b.cookie() }),
    });
    expect(row()?.verified).toBe(true);
  });

  it("refuses a code without an authenticator, and a password for another operator or for someone acting through the session", async () => {
    const h = host();
    const plain = await h.signUp();
    expect((await plain.b.verify({ code: "123456" })).json.ok).toBe(false);
    const other = await h.signUp();
    expect(
      (await plain.b.verify({ password: PASSWORD, as: other.id })).json.ok,
    ).toBe(false);
    expect(
      (await plain.b.verify({ password: PASSWORD, realActor: true })).json.ok,
    ).toBe(false);
    expect((await plain.b.verify({ password: PASSWORD })).json.ok).toBe(true);
  });

  it("refuses on a session better-auth has ended, though its cookie cache still answers it", async () => {
    const h = host({
      session: { cookieCache: { enabled: true, maxAge: 300 } },
    });
    const user = await h.signUpWithTotp();
    await h.hooks.end({ id: user.id, sessionId: user.sessionId! });
    expect(await h.signedIn(user.b)).toBe(true);
    const before = h.rows();
    expect((await user.b.verify({ code: totp(user.uri) })).json.ok).toBe(false);
    expect((await user.b.verify({ password: PASSWORD })).json.ok).toBe(false);
    expect(h.rows()).toEqual(before);
  });

  it("sends better-auth only the session's cookies, so a pending sign-in's two-factor cookie is never finished", async () => {
    const h = host();
    const user = await h.signUpWithTotp();
    // A second sign-in in the same browser waits for its code: better-auth
    // leaves a two_factor cookie beside the session's.
    const pending = h.browser();
    const started = await pending.auth("/sign-in/email", {
      email: user.email,
      password: PASSWORD,
    });
    expect(started.json.twoFactorRedirect).toBe(true);
    user.b.jar.set(
      "better-auth.two_factor",
      pending.jar.get("better-auth.two_factor")!,
    );
    const api = h.auth.api as unknown as Record<
      string,
      (input: { headers: Headers }) => Promise<unknown>
    >;
    const real = api.verifyTOTP!;
    const sent: string[] = [];
    api.verifyTOTP = async (input) => {
      sent.push(input.headers.get("cookie") ?? "");
      return await real(input);
    };
    try {
      expect((await user.b.verify({ code: totp(user.uri) })).json.ok).toBe(
        true,
      );
    } finally {
      api.verifyTOTP = real;
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(SESSION_TOKEN);
    expect(sent[0]).not.toContain("better-auth.two_factor");
    expect(user.b.cookie()).toContain("better-auth.two_factor");
  });
});

describe("locking, through createSecurityApi", () => {
  /**
   * A host whose admin set `onExpire: "lock"` with `unlockWith`, under a
   * 15m ceiling, and `user`'s screen locked: they asked about their session
   * (as the UI does), then were inactive past the 1m timeout.
   */
  async function locked(
    unlockWith: SessionPolicy["unlockWith"],
    options: { session?: BetterAuthOptions["session"] } = {},
  ) {
    const h = host({ ...options, maxIdle: "15m" });
    const user = await h.signUpWithTotp();
    const policy: SessionPolicy = {
      enabled: true,
      timeout: "1m",
      warnBefore: "10s",
      activity: ["pointer", "keyboard", "navigation", "write"],
      onExpire: "lock",
      unlockWith,
    };
    const saved = await user.b.api("PUT", "/session-policy", {
      policy,
      revision: null,
    });
    expect(saved.status).toBe(200);
    expect((await user.b.api("GET", "/session")).json.idle).toEqual(
      expect.objectContaining({ state: "active", onExpire: "lock" }),
    );
    h.clock.advance(2 * MINUTE);
    const refused = await user.b.api("GET", "/services");
    expect([refused.status, refused.json.code]).toEqual([
      401,
      "session_locked",
    ]);
    // Locked, not signed out: better-auth's session and cookies stay.
    expect(h.ends).toEqual([]);
    expect(refused.setCookies).toEqual([]);
    expect(h.rows()).toContain(user.sessionId!);
    expect((await user.b.api("GET", "/session")).json.idle).toEqual(
      expect.objectContaining({ state: "locked", unlockWith }),
    );
    return {
      h,
      user,
      unlock: (given: object) => user.b.api("POST", "/session/unlock", given),
    };
  }

  it("locks with 401 session_locked, and the right password opens it", async () => {
    const { h, user, unlock } = await locked("password");
    const wrong = await unlock({ password: "not this one!" });
    expect([wrong.status, wrong.json.code, wrong.json.attemptsLeft]).toEqual([
      422,
      "unlock_failed",
      4,
    ]);
    const opened = await unlock({ password: PASSWORD });
    expect(opened.status).toBe(200);
    expect(opened.json.idle).toEqual(
      expect.objectContaining({ state: "active", remainingMs: MINUTE }),
    );
    expect((await user.b.api("GET", "/services")).status).toBe(200);
    expect(h.rows()).toContain(user.sessionId!);
    expect(await h.sessionIdOf(user.b)).toBe(user.sessionId);
  });

  it("opens with a password and a code together, and a code works once", async () => {
    const { h, user, unlock } = await locked("password+totp");
    const code = totp(user.uri);
    expect((await unlock({ password: PASSWORD, code })).status).toBe(200);
    // Locked again: the same code is refused, as a used one.
    h.clock.advance(2 * MINUTE);
    expect((await user.b.api("GET", "/services")).json.code).toBe(
      "session_locked",
    );
    const again = await unlock({ password: PASSWORD, code });
    expect([again.status, again.json.code, again.json.attemptsLeft]).toEqual([
      422,
      "unlock_failed",
      4,
    ]);
    // better-auth itself would still take it (unless its 30 s window just
    // turned), so the refusal is bun-security's: each code used once.
    if (totp(user.uri) === code)
      expect((await user.b.verify({ code })).json.ok).toBe(true);
  });

  it("a wrong code is 422 with the tries left, and the fifth signs the person out of better-auth", async () => {
    const { h, user, unlock } = await locked("totp", {
      session: { cookieCache: { enabled: true, maxAge: 300 } },
    });
    const code = totp(user.uri);
    for (const left of [4, 3, 2, 1]) {
      const answer = await unlock({ code: wrong(code) });
      expect([
        answer.status,
        answer.json.code,
        answer.json.attemptsLeft,
      ]).toEqual([422, "unlock_failed", left]);
    }
    expect(h.rows()).toContain(user.sessionId!);
    const last = await unlock({ code: wrong(code) });
    expect([last.status, last.json.code]).toEqual([401, "session_expired"]);
    expect(h.ends).toEqual([{ sessionId: user.sessionId!, exchange: true }]);
    // Gone from better-auth's store, and its cookies cleared with it.
    expect(h.rows()).not.toContain(user.sessionId!);
    expect(cleared(last.setCookies)).toEqual(
      expect.arrayContaining([SESSION_DATA, SESSION_TOKEN]),
    );
    expect(await h.signedIn(user.b)).toBe(false);
    expect((await unlock({ code })).status).toBe(401);
  });

  it("signs out, rather than locks, someone whose account has no password", async () => {
    const h = host({ maxIdle: "15m" });
    const user = await h.signUp();
    for (const account of h.db.account ?? []) {
      if (account.userId === user.id) {
        account.providerId = "github";
        account.password = null;
      }
    }
    await user.b.api("PUT", "/session-policy", {
      policy: {
        enabled: true,
        timeout: "1m",
        warnBefore: "10s",
        activity: ["pointer", "keyboard", "navigation", "write"],
        onExpire: "lock",
        unlockWith: "password",
      },
      revision: null,
    });
    await user.b.api("GET", "/session");
    h.clock.advance(2 * MINUTE);
    const refused = await user.b.api("GET", "/services");
    expect([refused.status, refused.json.code]).toEqual([
      401,
      "session_expired",
    ]);
    expect(h.ends).toEqual([{ sessionId: user.sessionId!, exchange: true }]);
    expect(h.rows()).not.toContain(user.sessionId!);
  });
});
