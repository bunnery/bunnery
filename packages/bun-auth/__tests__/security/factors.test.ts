/**
 * `sessionFactors()` and `sessionStepUp`'s `factors` (plan §8.2, evidence
 * E18), over a real `betterAuth()` with the plugins whose sign-ins make a
 * session: what each flow records, that nobody else can set or keep it, and
 * the step-up's verdicts, with negative controls.
 */
import { Buffer } from "node:buffer";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter, ConfigError } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  admin,
  anonymous,
  emailOTP,
  genericOAuth,
  magicLink,
  phoneNumber,
  twoFactor,
  username,
} from "better-auth/plugins";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "../../lib";
import type { AuthFactor, SessionFactorsOptions } from "../../lib/security";
import {
  authOperator,
  sessionFactors,
  sessionStepUp,
} from "../../lib/security";
import { nextEmail, ORIGIN, PASSWORD } from "../helpers";
import type { Tables } from "./fixtures";
import { createAuthenticator } from "./webauthn";

const REAUTH = "https://app.example/sign-in?step-up=1";
const challenge = () => REAUTH;

/** An unsigned ID token: the tests' Google provider skips verification. */
function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: "https://accounts.google.com", aud: "cid", iat: now, exp: now + 3600, ...claims })}.sig`;
}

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

/** A better-auth instance with every plugin whose sign-in makes a session, mounted on an adapter. */
function host(options: { factors?: SessionFactorsOptions | false } = {}) {
  const db: Tables = {
    user: [],
    session: [],
    account: [],
    verification: [],
    twoFactor: [],
    passkey: [],
  };
  /** Codes and links the plugins "send", by `<kind>:<address>`. */
  const outbox = new Map<string, string>();
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    emailVerification: {
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        outbox.set(`verify:${user.email}`, url);
      },
    },
    logger: { disabled: true },
    rateLimit: { enabled: false },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    socialProviders: {
      google: {
        clientId: "cid",
        clientSecret: "secret",
        verifyIdToken: async () => true,
      },
    },
    plugins: [
      ...(options.factors === false ? [] : [sessionFactors(options.factors)]),
      twoFactor({
        otpOptions: {
          sendOTP: async ({ user, otp }) => {
            outbox.set(`2fa:${user.email}`, otp);
          },
        },
      }),
      username(),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          outbox.set(`link:${email}`, url);
        },
      }),
      emailOTP({
        sendVerificationOTP: async ({ email, otp, type }) => {
          outbox.set(`otp:${type}:${email}`, otp);
        },
      }),
      phoneNumber({
        signUpOnVerification: {
          getTempEmail: (phone) => `${phone.slice(1)}@phone.example.test`,
        },
        sendOTP: ({ phoneNumber: phone, code }) => {
          outbox.set(`sms:${phone}`, code);
        },
      }),
      passkey({ rpID: "localhost", origin: ORIGIN }),
      admin(),
      anonymous(),
      genericOAuth({
        config: [
          {
            providerId: "acme",
            clientId: "cid",
            clientSecret: "secret",
            authorizationUrl: "https://idp.example/authorize",
            tokenUrl: "https://idp.example/token",
            getUserInfo: async () => ({
              id: "acme-1",
              email: "acme@example.test",
              name: "Acme",
              emailVerified: true,
            }),
          },
        ],
      }),
    ],
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  mountAuth(app, auth, { warn: false });

  /** A browser: its cookies, and calls to the auth routes through the adapter. */
  function browser() {
    const jar = new Map<string, string>();
    const send = async (method: string, path: string, body?: unknown) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const response = await app.fetch(`/api/auth${path}`, {
        method,
        headers: {
          origin: ORIGIN,
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(text === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(text === undefined ? {} : { body: text }),
        redirect: "manual",
      });
      for (const header of response.headers.getSetCookie()) {
        const [pair = "", ...attributes] = header.split(";");
        const at = pair.indexOf("=");
        const name = pair.slice(0, at).trim();
        const value = pair.slice(at + 1);
        const expired =
          value === "" || attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
        if (expired) jar.delete(name);
        else jar.set(name, value);
      }
      const raw = await response.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // A redirect or an empty body.
      }
      return {
        status: response.status,
        json,
        location: response.headers.get("location"),
      };
    };
    return {
      jar,
      get cookie() {
        return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      },
      post: (path: string, body: unknown = {}) => send("POST", path, body),
      get: (path: string) => send("GET", path),
    };
  }
  type Browser = ReturnType<typeof browser>;

  /** The browser's session as `getSession` reads it: its user id and recorded factors. */
  async function current(b: Browser) {
    const found = await auth.api.getSession({
      headers: new Headers({ cookie: b.cookie }),
      query: { disableCookieCache: true },
    });
    if (found === null) return null;
    const session = found.session as { authFactors?: unknown };
    return { userId: found.user.id, factors: session.authFactors ?? null };
  }

  /** A user who signed up with a password, signed in in a browser of their own. */
  async function signUp(name = "Ada") {
    const b = browser();
    const email = nextEmail();
    const r = await b.post("/sign-up/email", {
      email,
      password: PASSWORD,
      name,
    });
    if (r.status !== 200) throw new Error(`sign-up: ${r.status}`);
    return { b, email, id: String((r.json.user as { id: string }).id) };
  }

  /** Turns TOTP on for a signed-in user; answers the TOTP URI and backup codes. */
  async function enableTotp(b: Browser) {
    const r = await b.post("/two-factor/enable", { password: PASSWORD });
    const uri = String(r.json.totpURI);
    const v = await b.post("/two-factor/verify-totp", { code: totp(uri) });
    if (v.status !== 200) throw new Error(`enable verify: ${v.status}`);
    return { uri, backupCodes: r.json.backupCodes as string[] };
  }

  /**
   * Each hook's verdict on the browser's session, through a real request
   * (`hook.verify` needs a `BunRequest`).
   */
  let route = 0;
  async function verdicts(
    b: Browser,
    operator: string,
    hooks: {
      verify: (req: BunRequest, op: { id: string }) => Promise<boolean>;
    }[],
  ): Promise<boolean[]> {
    route += 1;
    const answers: boolean[] = [];
    app.get(`/verdicts/${route}`, async (req, res) => {
      for (const hook of hooks) {
        answers.push(await hook.verify(req, { id: operator }));
      }
      res.send("ok");
    });
    await app.fetch(`/verdicts/${route}`, { headers: { cookie: b.cookie } });
    return answers;
  }

  return {
    auth,
    app,
    db,
    outbox,
    browser,
    current,
    signUp,
    enableTotp,
    verdicts,
  };
}

/** `fetch` faked for the two token endpoints the OAuth flows call; everything else passes through. */
function fakeTokenEndpoints() {
  const real = globalThis.fetch;
  return spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = input instanceof Request ? input.url : String(input);
    if (
      url.startsWith("https://oauth2.googleapis.com/token") ||
      url.startsWith("https://idp.example/token")
    ) {
      return Response.json({
        access_token: "at",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: idToken({
          sub: "g-1",
          email: "google@example.test",
          email_verified: true,
          name: "G",
        }),
      });
    }
    return real(input, init);
  }) as typeof fetch);
}

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

describe("sessionFactors: what each sign-in records", () => {
  it("password sign-ins and sign-up record password", async () => {
    const h = host();
    const { b, email } = await h.signUp();
    expect((await h.current(b))?.factors).toEqual(["password"]);
    const again = h.browser();
    await again.post("/sign-in/email", { email, password: PASSWORD });
    expect((await h.current(again))?.factors).toEqual(["password"]);
    await b.post("/update-user", { username: "ada_lovelace" });
    const byName = h.browser();
    await byName.post("/sign-in/username", {
      username: "ada_lovelace",
      password: PASSWORD,
    });
    expect((await h.current(byName))?.factors).toEqual(["password"]);
  }, 30_000);

  it("a two-factor sign-in records password and the second factor, on the session its verify creates (the interim one is deleted)", async () => {
    const h = host();
    const { b, email } = await h.signUp();
    const { uri, backupCodes } = await h.enableTotp(b);
    // Turning TOTP on rotates the session, which carries the old row's
    // "password" to the hook: the plugin overwrites it with what this
    // request proved.
    expect((await h.current(b))?.factors).toEqual(["totp"]);
    for (const second of ["totp", "otp", "backup-code"] as const) {
      const c = h.browser();
      const before = h.db.session.length;
      const signIn = await c.post("/sign-in/email", {
        email,
        password: PASSWORD,
      });
      expect(signIn.json.twoFactorRedirect).toBe(true);
      expect(h.db.session.length).toBe(before); // the interim session is gone
      let code = backupCodes[0] ?? "";
      if (second === "totp") code = totp(uri);
      if (second === "otp") {
        await c.post("/two-factor/send-otp");
        code = h.outbox.get(`2fa:${email}`) ?? "";
      }
      const v = await c.post(`/two-factor/verify-${second}`, { code });
      expect(v.status).toBe(200);
      expect(h.db.session.length).toBe(before + 1);
      expect((await h.current(c))?.factors).toEqual(["password", second]);
    }
  }, 30_000);

  it("a trusted device skips the code and records password only; a code verified while signed in makes no new session", async () => {
    const h = host();
    const { b, email } = await h.signUp();
    const { uri } = await h.enableTotp(b);
    const c = h.browser();
    await c.post("/sign-in/email", { email, password: PASSWORD });
    await c.post("/two-factor/verify-totp", {
      code: totp(uri),
      trustDevice: true,
    });
    expect((await h.current(c))?.factors).toEqual(["password", "totp"]);
    // Signed in: a second verify answers 200 with the same session.
    const sessions = h.db.session.length;
    expect(
      (await c.post("/two-factor/verify-totp", { code: totp(uri) })).status,
    ).toBe(200);
    expect(h.db.session.length).toBe(sessions);
    // The trusted device signs in without the code.
    await c.post("/sign-out");
    const trusted = await c.post("/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(trusted.json.twoFactorRedirect).toBeUndefined();
    expect((await h.current(c))?.factors).toEqual(["password"]);
  }, 30_000);

  it("a passkey sign-in records passkey; registering one with createSession records none", async () => {
    const h = host();
    const { b, id } = await h.signUp();
    const authenticator = await createAuthenticator("localhost", ORIGIN);
    const options = await b.get("/passkey/generate-register-options");
    const registered = await b.post("/passkey/verify-registration", {
      response: await authenticator.register(String(options.json.challenge)),
      createSession: true,
    });
    expect(registered.status).toBe(200);
    expect(await h.current(b)).toEqual({ userId: id, factors: [] });
    const c = h.browser();
    const asked = await c.get("/passkey/generate-authenticate-options");
    const signedIn = await c.post("/passkey/verify-authentication", {
      response: await authenticator.assert(String(asked.json.challenge)),
    });
    expect(signedIn.status).toBe(200);
    expect(await h.current(c)).toEqual({ userId: id, factors: ["passkey"] });
  }, 30_000);

  it("social sign-ins record social: Google's callback, an ID token, a generic OAuth provider's callback", async () => {
    const spy = fakeTokenEndpoints();
    restore = () => spy.mockRestore();
    const h = host();
    const google = h.browser();
    const start = await google.post("/sign-in/social", {
      provider: "google",
      callbackURL: "/",
    });
    const state = new URL(String(start.json.url)).searchParams.get("state");
    const back = await google.get(`/callback/google?code=c&state=${state}`);
    expect([back.status, back.location]).toEqual([302, "/"]);
    expect((await h.current(google))?.factors).toEqual(["social"]);

    const token = h.browser();
    const withToken = await token.post("/sign-in/social", {
      provider: "google",
      idToken: { token: idToken({ sub: "g-1", email: "google@example.test" }) },
    });
    expect(withToken.status).toBe(200);
    expect((await h.current(token))?.factors).toEqual(["social"]);

    // Generic OAuth's providers sign in through the same core routes.
    const acme = h.browser();
    const begin = await acme.post("/sign-in/social", {
      provider: "acme",
      callbackURL: "/",
    });
    const acmeState = new URL(String(begin.json.url)).searchParams.get("state");
    const done = await acme.get(`/callback/acme?code=c&state=${acmeState}`);
    expect([done.status, done.location]).toEqual([302, "/"]);
    expect((await h.current(acme))?.factors).toEqual(["social"]);
  }, 30_000);

  it("e-mail and SMS sign-ins record magic-link, email-otp and phone-otp", async () => {
    const h = host();
    const { email } = await h.signUp();
    const link = h.browser();
    await link.post("/sign-in/magic-link", { email });
    const url = new URL(h.outbox.get(`link:${email}`) ?? "");
    await link.get(`${url.pathname.replace("/api/auth", "")}${url.search}`);
    expect((await h.current(link))?.factors).toEqual(["magic-link"]);

    const code = h.browser();
    await code.post("/email-otp/send-verification-otp", {
      email,
      type: "sign-in",
    });
    await code.post("/sign-in/email-otp", {
      email,
      otp: h.outbox.get(`otp:sign-in:${email}`),
    });
    expect((await h.current(code))?.factors).toEqual(["email-otp"]);

    const sms = h.browser();
    await sms.post("/phone-number/send-otp", { phoneNumber: "+15550000001" });
    await sms.post("/phone-number/verify", {
      phoneNumber: "+15550000001",
      code: h.outbox.get("sms:+15550000001"),
    });
    expect((await h.current(sms))?.factors).toEqual(["phone-otp"]);
  }, 30_000);

  it("records none where nothing was proved: verify-email's sign-in, anonymous, impersonation, two-factor's disable, a session made outside a request", async () => {
    const h = host();
    const { email } = await h.signUp();
    const verify = h.browser();
    await verify.post("/send-verification-email", { email });
    const url = new URL(h.outbox.get(`verify:${email}`) ?? "");
    await verify.get(`${url.pathname.replace("/api/auth", "")}${url.search}`);
    expect((await h.current(verify))?.factors).toEqual([]);

    const anon = h.browser();
    await anon.post("/sign-in/anonymous");
    expect((await h.current(anon))?.factors).toEqual([]);

    const root = await h.signUp("Root");
    const rootRow = h.db.user.find((user) => user.id === root.id);
    if (rootRow) rootRow.role = "admin";
    const target = await h.signUp("Target");
    const as = await root.b.post("/admin/impersonate-user", {
      userId: target.id,
    });
    expect(as.status).toBe(200);
    expect(await h.current(root.b)).toEqual({ userId: target.id, factors: [] });

    const twoFactorUser = await h.signUp();
    await h.enableTotp(twoFactorUser.b);
    await twoFactorUser.b.post("/two-factor/disable", { password: PASSWORD });
    expect((await h.current(twoFactorUser.b))?.factors).toEqual([]);

    const ctx = await h.auth.$context;
    const made = await ctx.internalAdapter.createSession(target.id);
    const row = h.db.session.find((session) => session.id === made.id);
    expect(row?.authFactors).toEqual([]);
  }, 30_000);

  it("change-password with revokeOtherSessions records password", async () => {
    const h = host();
    const { b } = await h.signUp();
    const r = await b.post("/change-password", {
      currentPassword: PASSWORD,
      newPassword: `${PASSWORD}!`,
      revokeOtherSessions: true,
    });
    expect(r.status).toBe(200);
    expect((await h.current(b))?.factors).toEqual(["password"]);
  }, 30_000);
});

describe("sessionFactors: nobody else sets or keeps the field", () => {
  it("ignores it in sign-in bodies, refuses it in /update-session and auth.api.updateSession, keeps it through a refresh", async () => {
    const h = host();
    const email = nextEmail();
    const b = h.browser();
    await b.post("/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
      authFactors: ["totp"],
    });
    expect((await h.current(b))?.factors).toEqual(["password"]);
    await b.post("/sign-in/email", {
      email,
      password: PASSWORD,
      authFactors: ["totp"],
    });
    expect((await h.current(b))?.factors).toEqual(["password"]);

    const update = await b.post("/update-session", { authFactors: ["totp"] });
    expect([update.status, update.json.code]).toEqual([
      400,
      "FIELD_NOT_ALLOWED",
    ]);
    let thrown: unknown;
    try {
      await h.auth.api.updateSession({
        body: { authFactors: ["totp"] },
        headers: new Headers({ cookie: b.cookie }),
      });
    } catch (error) {
      thrown = error;
    }
    expect((thrown as { body?: { code?: string } }).body?.code).toBe(
      "FIELD_NOT_ALLOWED",
    );
    expect((await h.current(b))?.factors).toEqual(["password"]);

    // A refresh moves expiresAt and keeps the factors.
    const row = h.db.session.at(-1);
    if (row) row.expiresAt = new Date(Date.now() + 60_000);
    await h.current(b);
    expect(
      new Date(String(h.db.session.at(-1)?.expiresAt)).getTime(),
    ).toBeGreaterThan(Date.now() + 120_000);
    expect((await h.current(b))?.factors).toEqual(["password"]);
  }, 30_000);
});

describe("sessionFactors: resolve", () => {
  it("is asked first; undefined falls back to the built-in table; a value that is not a factor fails the sign-in", async () => {
    const seen: string[] = [];
    let answer: readonly AuthFactor[] | undefined = ["passkey"];
    const h = host({
      factors: {
        resolve: (ctx) => {
          seen.push(String(ctx.path));
          return answer;
        },
      },
    });
    const { b, email } = await h.signUp();
    expect(seen).toEqual(["/sign-up/email"]);
    expect((await h.current(b))?.factors).toEqual(["passkey"]);
    answer = undefined;
    const c = h.browser();
    await c.post("/sign-in/email", { email, password: PASSWORD });
    expect((await h.current(c))?.factors).toEqual(["password"]);
    answer = ["fingerprint" as AuthFactor];
    const d = h.browser();
    const refused = await d.post("/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(refused.status).toBe(500);
    expect(await h.current(d)).toBeNull();
    expect(() => sessionFactors({ resolve: "x" as never })).toThrow(TypeError);
  }, 30_000);
});

describe("sessionStepUp: factors", () => {
  it("passes a session made with the factors asked for, fails one that was not, and any entry passing is enough", async () => {
    const h = host();
    const { b, email, id } = await h.signUp();
    const hooks = [
      sessionStepUp(h.auth, { maxAge: "10m", challenge }),
      sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        factors: ["password"],
      }),
      sessionStepUp(h.auth, { maxAge: "10m", challenge, factors: ["totp"] }),
      sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        factors: [["password", "totp"]],
      }),
      sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        factors: [["password", "totp"], "passkey"],
      }),
      sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        factors: [["password", "passkey"]],
      }),
    ];
    // Password only: fails every TOTP requirement.
    expect(await h.verdicts(b, id, hooks)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    const { uri } = await h.enableTotp(b);
    const c = h.browser();
    await c.post("/sign-in/email", { email, password: PASSWORD });
    await c.post("/two-factor/verify-totp", { code: totp(uri) });
    expect(await h.verdicts(c, id, hooks)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    // Passkey: the any-of entry passes it.
    const authenticator = await createAuthenticator("localhost", ORIGIN);
    const options = await c.get("/passkey/generate-register-options");
    await c.post("/passkey/verify-registration", {
      response: await authenticator.register(String(options.json.challenge)),
    });
    const p = h.browser();
    const asked = await p.get("/passkey/generate-authenticate-options");
    await p.post("/passkey/verify-authentication", {
      response: await authenticator.assert(String(asked.json.challenge)),
    });
    expect(await h.verdicts(p, id, hooks)).toEqual([
      true,
      false,
      false,
      false,
      true,
      false,
    ]);
    // maxAge still decides first.
    for (const session of h.db.session) {
      session.createdAt = new Date(Date.now() - 11 * 60_000);
    }
    expect(await h.verdicts(c, id, hooks)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  }, 30_000);

  it("fails closed on a session with nothing recorded: one made before the plugin, or with the field emptied", async () => {
    const h = host();
    const { b, id } = await h.signUp();
    const hook = sessionStepUp(h.auth, {
      maxAge: "10m",
      challenge,
      factors: ["password"],
    });
    expect(await h.verdicts(b, id, [hook])).toEqual([true]);
    const row = h.db.session.at(-1);
    if (row) delete row.authFactors;
    expect(await h.verdicts(b, id, [hook])).toEqual([false]);
    if (row) row.authFactors = null;
    expect(await h.verdicts(b, id, [hook])).toEqual([false]);
    if (row) row.authFactors = [];
    expect(await h.verdicts(b, id, [hook])).toEqual([false]);
    if (row) row.authFactors = ["password"];
    expect(await h.verdicts(b, id, [hook])).toEqual([true]);
  }, 30_000);

  it("holds both checks: an impersonation session fails by default, and with allowImpersonation it still has no factors to show", async () => {
    const h = host();
    const root = await h.signUp("Root");
    const rootRow = h.db.user.find((user) => user.id === root.id);
    if (rootRow) rootRow.role = "admin";
    const target = await h.signUp("Target");
    const as = await root.b.post("/admin/impersonate-user", {
      userId: target.id,
    });
    expect(as.status).toBe(200);
    const hooks = [
      sessionStepUp(h.auth, { maxAge: "10m", challenge }),
      sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        allowImpersonation: true,
      }),
      sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        factors: ["password"],
      }),
      sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        allowImpersonation: true,
        factors: ["password"],
      }),
    ];
    expect(await h.verdicts(root.b, target.id, hooks)).toEqual([
      false,
      true,
      false,
      false,
    ]);
    // The target's own password session passes all four.
    expect(await h.verdicts(target.b, target.id, hooks)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    // A recorded factor does not let an impersonation through by default.
    const row = h.db.session.find((session) => session.impersonatedBy);
    if (row) row.authFactors = ["password"];
    expect(await h.verdicts(root.b, target.id, hooks)).toEqual([
      false,
      true,
      false,
      true,
    ]);
  }, 30_000);

  it("guards a control plane: a password session is asked to step up, a two-factor sign-in goes ahead", async () => {
    const h = host();
    const owner = await h.signUp("Owner");
    const { uri } = await h.enableTotp(owner.b);
    const api = createSecurityApi({
      store: memoryStore(),
      authenticate: authOperator(h.auth),
      owners: [owner.id],
      stepUp: sessionStepUp(h.auth, {
        maxAge: "10m",
        challenge,
        factors: [["password", "totp"]],
      }),
      bans: { apiKeys: false, users: false },
      signing: { keyId: "k", sign: () => new Uint8Array(64) },
      audit: {
        signing: {
          keyId: "ak",
          privateKey: generateKeyPairSync("ed25519").privateKey,
        },
        allowNoExternalCheckpoints: true,
      },
      basePath: "/admin/security-api",
    });
    h.app.use(api.basePath, api.router);
    const draft = await h.app.fetch(`${api.basePath}/policies/global/draft`, {
      method: "PUT",
      headers: {
        origin: ORIGIN,
        "x-bun-security-csrf": "1",
        "content-type": "application/json",
        cookie: owner.b.cookie,
      },
      body: JSON.stringify({ policy: {}, revision: null }),
    });
    expect(draft.status).toBe(200);
    const publish = async (cookie: string) => {
      const response = await h.app.fetch(
        `${api.basePath}/policies/global/publish`,
        {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-bun-security-csrf": "1",
            "content-type": "application/json",
            cookie,
          },
          body: JSON.stringify({ expectedHead: null }),
        },
      );
      return {
        status: response.status,
        body: (await response.json()) as Record<string, unknown>,
      };
    };
    // After enabling TOTP the session records totp alone: not enough.
    const stale = await publish(owner.b.cookie);
    expect([stale.status, stale.body.code, stale.body.stepUpUrl]).toEqual([
      401,
      "step_up_required",
      REAUTH,
    ]);
    const again = h.browser();
    await again.post("/sign-in/email", {
      email: owner.email,
      password: PASSWORD,
    });
    await again.post("/two-factor/verify-totp", { code: totp(uri) });
    expect((await publish(again.cookie)).status).toBe(200);
  }, 30_000);

  it("refuses factors without the plugin, and an empty list, an empty entry or a value that is not a factor", () => {
    const without = host({ factors: false });
    expect(() =>
      sessionStepUp(without.auth, {
        maxAge: "10m",
        challenge,
        factors: ["password"],
      }),
    ).toThrow(/sessionFactors\(\) plugin/);
    expect(() =>
      sessionStepUp(without.auth, { maxAge: "10m", challenge }),
    ).not.toThrow();
    const { auth } = host();
    expect(() =>
      sessionStepUp(auth, { maxAge: "10m", challenge, factors: ["password"] }),
    ).not.toThrow();
    for (const factors of [
      [],
      [[]],
      ["fingerprint"],
      [["password", "fingerprint"]],
      "password",
    ]) {
      expect(() =>
        sessionStepUp(auth, {
          maxAge: "10m",
          challenge,
          factors: factors as never,
        }),
      ).toThrow(ConfigError);
    }
  });
});
