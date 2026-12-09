/**
 * `stepUpHandler` (bunnery/bunnery#937) over a real `betterAuth()` with
 * `twoFactor()` and `sessionFactors()`, mounted beside better-auth on a
 * @bunnery/common adapter, driven by a cookie jar as a browser would: the tab's
 * session survives the password step, the code makes a new session that
 * `sessionStepUp` counts as fresh, and each rule has a negative control
 * through the handler's test seams.
 */
import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { describe, expect, it } from "bun:test";
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, ConfigError } from "@bunnery/common";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { twoFactor } from "better-auth/plugins";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "../../lib";
import {
  sessionFactors,
  sessionStepUp,
  stepUpHandler,
} from "../../lib/security";
import type {
  StepUpHandlerInternals,
  StepUpHandlerOptions,
} from "../../lib/security/stepUpHandler";
import { createStepUpHandler } from "../../lib/security/stepUpHandler";
import { nextEmail, ORIGIN, PASSWORD } from "../helpers";
import type { Tables } from "./fixtures";

/** Where the handler is mounted in these tests (its default). */
const BASE = "/api/auth-step-up";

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

/** Options for {@link host}. */
interface HostOptions {
  /** The handler's options. */
  stepUp?: StepUpHandlerOptions;
  /** The handler's test seams. */
  internals?: StepUpHandlerInternals;
  /** better-auth's rate limiter; default off. */
  rateLimit?: BetterAuthOptions["rateLimit"];
  /** better-auth's trusted origins. */
  trustedOrigins?: string[];
  /** The two-factor plugin's options. */
  twoFactor?: Parameters<typeof twoFactor>[0];
  /**
   * The app's client-address header: better-auth's `ipAddressHeaders` and
   * `mountAuth`'s `clientIpHeader`. The handler's own option is `stepUp`'s.
   */
  clientIpHeader?: string;
}

/** better-auth with two-factor and the factors plugin, mounted with the step-up handler. */
function host(options: HostOptions = {}) {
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
    rateLimit: options.rateLimit ?? { enabled: false },
    onAPIError: { throw: true },
    ...(options.trustedOrigins
      ? { trustedOrigins: options.trustedOrigins }
      : {}),
    advanced: {
      ipAddress: {
        ipAddressHeaders: [options.clientIpHeader ?? DEFAULT_CLIENT_IP_HEADER],
      },
    },
    plugins: [twoFactor(options.twoFactor), sessionFactors()],
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  mountAuth(app, auth, {
    warn: false,
    ...(options.clientIpHeader === undefined
      ? {}
      : { clientIpHeader: options.clientIpHeader }),
  });
  const stepUp = createStepUpHandler(
    auth,
    options.stepUp,
    options.internals ?? {},
  );
  app.use(stepUp.basePath, stepUp.router);
  const hook = sessionStepUp(auth, {
    maxAge: "10m",
    factors: [["password", "totp"]],
    challenge: "/security/step-up",
  });
  let route = 0;

  /** A browser: a cookie jar, and requests through the adapter. */
  function browser(peer = "10.0.0.4") {
    const jar = new Map<string, string>();
    const send = async (
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const response = await app.fetch(path, {
        method,
        headers: {
          origin: ORIGIN,
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(text === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        ...(text === undefined ? {} : { body: text }),
        redirect: "manual",
        remoteAddress: peer,
      });
      const setCookies = response.headers.getSetCookie();
      for (const header of setCookies) {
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
        // An empty body.
      }
      return {
        status: response.status,
        json,
        setCookies,
        type: response.headers.get("content-type"),
        retryAfter: response.headers.get("retry-after"),
      };
    };
    return {
      jar,
      get cookie() {
        return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      },
      auth: (path: string, body: unknown = {}) =>
        send("POST", `/api/auth${path}`, body),
      state: () => send("GET", `${BASE}/state`),
      password: (password: string, headers?: Record<string, string>) =>
        send("POST", `${BASE}/password`, { password }, headers),
      code: (code: string, headers?: Record<string, string>) =>
        send("POST", `${BASE}/totp`, { code }, headers),
      send,
    };
  }
  type Browser = ReturnType<typeof browser>;

  /** The browser's session: its user, token and recorded factors, or `null`. */
  async function current(b: Browser) {
    const found = await auth.api.getSession({
      headers: new Headers({ cookie: b.cookie }),
      query: { disableCookieCache: true },
    });
    if (found === null) return null;
    const session = found.session as { authFactors?: unknown; token: string };
    return {
      userId: found.user.id,
      token: session.token,
      factors: session.authFactors ?? null,
    };
  }

  /** Whether a session with `token` is still stored. */
  function stored(token: string): boolean {
    return (db.session ?? []).some((row) => row.token === token);
  }

  /** `sessionStepUp`'s verdict on the browser's session, for `operator`. */
  async function verdict(b: Browser, operator: string): Promise<boolean> {
    route += 1;
    let answer = false;
    app.get(`/verdict/${route}`, async (req: BunRequest, res) => {
      answer = await hook.verify(req, { id: operator });
      res.send("ok");
    });
    await app.fetch(`/verdict/${route}`, { headers: { cookie: b.cookie } });
    return answer;
  }

  /** A user signed up and signed in in a browser of their own. */
  async function signUp(peer?: string) {
    const b = browser(peer);
    const email = nextEmail();
    const r = await b.auth("/sign-up/email", {
      email,
      password: PASSWORD,
      name: "Ada",
    });
    if (r.status !== 200) throw new Error(`sign-up: ${r.status}`);
    return { b, email, id: String((r.json.user as { id: string }).id) };
  }

  /** A user with TOTP on, signed in in their browser: the TOTP URI. */
  async function signUpWithTotp(peer?: string) {
    const user = await signUp(peer);
    const r = await user.b.auth("/two-factor/enable", { password: PASSWORD });
    const uri = String(r.json.totpURI);
    const v = await user.b.auth("/two-factor/verify-totp", { code: totp(uri) });
    if (v.status !== 200) throw new Error(`enable verify: ${v.status}`);
    return { ...user, uri };
  }

  return {
    auth,
    app,
    db,
    stepUp,
    browser,
    current,
    stored,
    verdict,
    signUp,
    signUpWithTotp,
  };
}

/** The cookie names in `Set-Cookie` lines. */
function names(lines: readonly string[]): string[] {
  return lines.map((line) => line.slice(0, line.indexOf("=")).trim());
}

/** Whether any line sets or expires one of the session's cookies. */
function touchesSession(lines: readonly string[]): boolean {
  return names(lines).some((name) =>
    /session_token|session_data|account_data|dont_remember/.test(name),
  );
}

describe("stepUpHandler: the password step", () => {
  it("asks for the code and leaves the tab's session alone", async () => {
    const h = host();
    const { b, id } = await h.signUpWithTotp();
    const before = await h.current(b);
    const r = await b.password(PASSWORD);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ next: "totp", methods: ["totp"] });
    expect(names(r.setCookies)).toEqual(["better-auth.two_factor"]);
    expect(touchesSession(r.setCookies)).toBe(false);
    // The tab is still signed in, with the same session.
    expect(await h.current(b)).toEqual(before);
    expect(before?.userId).toBe(id);
  });

  it("negative control: forwarding the session's cookies signs the tab out", async () => {
    const h = host({ internals: { forwardSessionCookies: true } });
    const { b } = await h.signUpWithTotp();
    const r = await b.password(PASSWORD);
    expect(r.status).toBe(200);
    expect(touchesSession(r.setCookies)).toBe(true);
    expect(await h.current(b)).toBeNull();
  });

  it("signs in with the session's own e-mail address: the body's is ignored", async () => {
    const h = host();
    const one = await h.signUpWithTotp();
    const other = await h.signUpWithTotp();
    const r = await one.b.send("POST", `${BASE}/password`, {
      email: other.email,
      password: PASSWORD,
    });
    expect(r.status).toBe(200);
    const done = await one.b.code(totp(one.uri));
    expect(done.status).toBe(200);
    expect((await h.current(one.b))?.userId).toBe(one.id);
  });

  it("refuses a wrong password, touching nothing", async () => {
    const h = host();
    const { b } = await h.signUpWithTotp();
    const before = await h.current(b);
    const r = await b.password("not the password");
    expect(r.status).toBe(401);
    expect(r.type).toBe("application/problem+json; charset=utf-8");
    expect(r.json).toMatchObject({
      type: "urn:bun-auth:error:INVALID_CREDENTIALS",
      status: 401,
      code: "INVALID_CREDENTIALS",
    });
    expect(touchesSession(r.setCookies)).toBe(false);
    expect(await h.current(b)).toEqual(before);
  });
});

describe("stepUpHandler: the code step", () => {
  it("makes a new session with password and totp, which sessionStepUp passes, and revokes the old", async () => {
    const h = host();
    const { b, id, uri } = await h.signUpWithTotp();
    const old = await h.current(b);
    expect(await h.verdict(b, id)).toBe(false);
    await b.password(PASSWORD);
    const r = await b.code(totp(uri));
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
    expect(names(r.setCookies)).toContain("better-auth.session_token");
    expect(names(r.setCookies)).not.toContain("better-auth.trust_device");
    const now = await h.current(b);
    expect(now?.userId).toBe(id);
    expect(now?.token).not.toBe(old?.token);
    expect(now?.factors).toEqual(["password", "totp"]);
    expect(await h.verdict(b, id)).toBe(true);
    expect(h.stored(old!.token)).toBe(false);
  });

  it("negative control: sending the session's cookies makes no new session, and the step-up still fails", async () => {
    const h = host({ internals: { sendSessionCookies: true } });
    const { b, id, uri } = await h.signUpWithTotp();
    const old = await h.current(b);
    await b.password(PASSWORD);
    const r = await b.code(totp(uri));
    expect(r.status).toBe(200);
    expect((await h.current(b))?.token).toBe(old?.token);
    expect(await h.verdict(b, id)).toBe(false);
  });

  it("keeps the old session with revokePrevious: false", async () => {
    const h = host({ stepUp: { revokePrevious: false } });
    const { b, uri } = await h.signUpWithTotp();
    const old = await h.current(b);
    await b.password(PASSWORD);
    expect((await b.code(totp(uri))).status).toBe(200);
    expect((await h.current(b))?.token).not.toBe(old?.token);
    expect(h.stored(old!.token)).toBe(true);
  });

  it("revokes another user's session and forwards nothing (DIFFERENT_USER)", async () => {
    const h = host();
    const ada = await h.signUpWithTotp();
    const bob = await h.signUpWithTotp();
    // Bob's password step, in his browser, leaves his two-factor cookie;
    // it ends up in Ada's.
    const bobBrowser = h.browser();
    const started = await bobBrowser.auth("/sign-in/email", {
      email: bob.email,
      password: PASSWORD,
    });
    expect(started.json.twoFactorRedirect).toBe(true);
    ada.b.jar.set(
      "better-auth.two_factor",
      bobBrowser.jar.get("better-auth.two_factor")!,
    );
    const adaSession = await h.current(ada.b);
    const bobSessions = h.db.session.filter((row) => row.userId === bob.id);
    const r = await ada.b.code(totp(bob.uri));
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("DIFFERENT_USER");
    expect(r.setCookies).toEqual([]);
    expect(await h.current(ada.b)).toEqual(adaSession);
    expect(h.db.session.filter((row) => row.userId === bob.id)).toEqual(
      bobSessions,
    );
  });

  it("answers a code with no password step waiting CHALLENGE_EXPIRED, and a wrong one INVALID_CODE", async () => {
    const h = host();
    const { b, uri } = await h.signUpWithTotp();
    const none = await b.code(totp(uri));
    expect(none.status).toBe(401);
    expect(none.json.code).toBe("CHALLENGE_EXPIRED");
    await b.password(PASSWORD);
    const bad = await b.code(wrong(totp(uri)));
    expect(bad.status).toBe(401);
    expect(bad.json.code).toBe("INVALID_CODE");
    expect(touchesSession(bad.setCookies)).toBe(false);
    expect((await b.code(totp(uri))).status).toBe(200);
  });

  it("answers a spent challenge TOO_MANY_ATTEMPTS", async () => {
    const h = host({ twoFactor: { accountLockout: { enabled: false } } });
    const { b, uri } = await h.signUpWithTotp();
    await b.password(PASSWORD);
    const codes: unknown[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await b.code(wrong(totp(uri)))).json.code);
    }
    expect(codes.slice(0, 5)).toEqual(
      Array.from({ length: 5 }, () => "INVALID_CODE"),
    );
    expect(codes[5]).toBe("TOO_MANY_ATTEMPTS");
  });

  it("answers a locked account ACCOUNT_LOCKED", async () => {
    const h = host({ twoFactor: { accountLockout: { maxFailedAttempts: 2 } } });
    const { b, uri } = await h.signUpWithTotp();
    await b.password(PASSWORD);
    await b.code(wrong(totp(uri)));
    await b.code(wrong(totp(uri)));
    const r = await b.code(totp(uri));
    expect(r.status).toBe(429);
    expect(r.json.code).toBe("ACCOUNT_LOCKED");
  });
});

describe("stepUpHandler: trusted devices", () => {
  it("strips trust_device, so a trusted browser is still asked for the code, and never sets it", async () => {
    const h = host();
    const { b, email, uri } = await h.signUpWithTotp();
    // Sign in again, trusting this browser.
    await b.auth("/sign-out");
    await b.auth("/sign-in/email", { email, password: PASSWORD });
    const trusted = await b.auth("/two-factor/verify-totp", {
      code: totp(uri),
      trustDevice: true,
    });
    expect(names(trusted.setCookies)).toContain("better-auth.trust_device");
    const trust = b.jar.get("better-auth.trust_device")!;

    const r = await b.password(PASSWORD);
    expect(r.json).toEqual({ next: "totp", methods: ["totp"] });
    expect(names(r.setCookies)).not.toContain("better-auth.trust_device");
    const done = await b.code(totp(uri));
    expect(names(done.setCookies)).not.toContain("better-auth.trust_device");
    expect((await h.current(b))?.factors).toEqual(["password", "totp"]);

    // Control: the cookie is a valid trust, which skips the code on a plain sign-in.
    const plain = h.browser();
    plain.jar.set("better-auth.trust_device", trust);
    const skipped = await plain.auth("/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(skipped.json.twoFactorRedirect).toBeUndefined();
    expect((await h.current(plain))?.factors).toEqual(["password"]);
  });
});

describe("stepUpHandler: better-auth's own routes", () => {
  const limited: BetterAuthOptions["rateLimit"] = {
    enabled: true,
    storage: "memory",
    window: 60,
    max: 100,
    customRules: { "/sign-in/email": { window: 60, max: 3 } },
  };

  it("goes through better-auth's rate limiter (auth.handler)", async () => {
    const h = host({ rateLimit: limited });
    const { b } = await h.signUpWithTotp("10.0.0.21");
    const statuses: number[] = [];
    let last: Awaited<ReturnType<typeof b.password>> | undefined;
    for (let i = 0; i < 4; i++) {
      last = await b.password("not the password");
      statuses.push(last.status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect(last?.json.code).toBe("TOO_MANY_REQUESTS");
    expect(Number(last?.retryAfter)).toBeGreaterThan(0);
  });

  it("negative control: through auth.api the limiter never counts", async () => {
    const h = host({ rateLimit: limited, internals: { viaApi: true } });
    const { b } = await h.signUpWithTotp("10.0.0.22");
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await b.password("not the password")).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401]);
  });
});

describe("stepUpHandler: clientIpHeader", () => {
  // Kept in this host's own tables: better-auth's "memory" storage is one
  // map for every instance in the process, so one test's spent limit (or
  // the shared bucket of a request with no address) would reach the next.
  const limited: BetterAuthOptions["rateLimit"] = {
    enabled: true,
    storage: "database",
    window: 60,
    max: 100,
    customRules: { "/sign-in/email": { window: 60, max: 3 } },
  };
  const HEADER = "x-app-client-ip";

  /**
   * An app whose better-auth reads `HEADER`, and two clients: Ada spends
   * four password attempts at the step-up, then Bob tries four of his own
   * (with `forged` as extra headers). The statuses of each, in order.
   */
  async function twoClients(
    stepUp: StepUpHandlerOptions,
    forged: Record<string, string> = {},
  ) {
    const h = host({ rateLimit: limited, clientIpHeader: HEADER, stepUp });
    const ada = (await h.signUp("10.0.0.41")).b;
    const bob = (await h.signUp("10.0.0.42")).b;
    const statuses = { ada: [] as number[], bob: [] as number[] };
    for (let i = 0; i < 4; i++) {
      statuses.ada.push((await ada.password("not the password")).status);
    }
    for (let i = 0; i < 4; i++) {
      statuses.bob.push(
        (await bob.password("not the password", forged)).status,
      );
    }
    return statuses;
  }

  it("keys better-auth's limiter per client in the app's header", async () => {
    const statuses = await twoClients({ clientIpHeader: HEADER });
    expect(statuses.ada).toEqual([401, 401, 401, 429]);
    expect(statuses.bob).toEqual([401, 401, 401, 429]);
  });

  it("negative control: without the option the clients share one limit", async () => {
    // The handler sets x-bun-auth-client-ip, which this better-auth never
    // reads: no request has an address, and all share one bucket.
    const statuses = await twoClients({});
    expect(statuses.ada).toEqual([401, 401, 401, 429]);
    expect(statuses.bob).toEqual([429, 429, 429, 429]);
  });

  it("replaces a copy of the header the client sent", async () => {
    // Bob names Ada's spent address; he is still counted as himself.
    const statuses = await twoClients(
      { clientIpHeader: HEADER },
      { [HEADER]: "10.0.0.41" },
    );
    expect(statuses.ada).toEqual([401, 401, 401, 429]);
    expect(statuses.bob).toEqual([401, 401, 401, 429]);
  });

  it("is checked with mountAuth's rules", () => {
    const { auth } = host();
    for (const clientIpHeader of ["", "a header", 1]) {
      expect(() =>
        stepUpHandler(auth, {
          clientIpHeader: clientIpHeader as string,
        }),
      ).toThrow("stepUpHandler(): clientIpHeader must be a header name");
    }
  });
});

describe("stepUpHandler: refusals before better-auth", () => {
  it("needs a session on every route", async () => {
    const h = host();
    const b = h.browser();
    for (const r of [
      await b.state(),
      await b.password(PASSWORD),
      await b.code("123456"),
    ]) {
      expect(r.status).toBe(401);
      expect(r.json.code).toBe("UNAUTHORIZED");
    }
  });

  it("refuses a body that is not JSON (415)", async () => {
    const h = host();
    const { b } = await h.signUpWithTotp();
    const r = await b.send("POST", `${BASE}/password`, undefined, {
      "content-type": "application/x-www-form-urlencoded",
    });
    expect(r.status).toBe(415);
    expect(r.json.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  it("refuses a foreign or missing Origin (403)", async () => {
    const h = host();
    const { b } = await h.signUpWithTotp();
    const foreign = await b.password(PASSWORD, {
      origin: "https://evil.example",
    });
    expect(foreign.status).toBe(403);
    expect(foreign.json.code).toBe("FORBIDDEN_ORIGIN");
    const missing = await b.password(PASSWORD, { origin: "" });
    expect(missing.status).toBe(403);
    expect(touchesSession(foreign.setCookies)).toBe(false);
  });

  it("trusts better-auth's trusted origins by default; trustedOrigins replaces them", async () => {
    const admin = "https://admin.example";
    const open = host({ trustedOrigins: [admin] });
    const one = await open.signUpWithTotp();
    expect((await one.b.password(PASSWORD, { origin: admin })).status).toBe(
      200,
    );
    const closed = host({
      trustedOrigins: [admin],
      stepUp: { trustedOrigins: [] },
    });
    const two = await closed.signUpWithTotp();
    const r = await two.b.password(PASSWORD, { origin: admin });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("FORBIDDEN_ORIGIN");
  });
});

describe("stepUpHandler: /state and users without two-factor", () => {
  it("reports the signed-in user and the methods", async () => {
    const h = host();
    const { b, id, email } = await h.signUpWithTotp();
    const r = await b.state();
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      user: { id, email, name: "Ada" },
      twoFactor: true,
      methods: ["totp"],
    });
    const plain = await h.signUp();
    expect((await plain.b.state()).json).toMatchObject({
      twoFactor: false,
      methods: [],
    });
  });

  it("completes with the password alone by default, a new session recording password", async () => {
    const h = host();
    const { b, id } = await h.signUp();
    const old = await h.current(b);
    const r = await b.password(PASSWORD);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
    const now = await h.current(b);
    expect(now?.userId).toBe(id);
    expect(now?.token).not.toBe(old?.token);
    expect(now?.factors).toEqual(["password"]);
    expect(h.stored(old!.token)).toBe(false);
  });

  it('refuses with secondFactor: "required", revoking the session the password made', async () => {
    const h = host({ stepUp: { secondFactor: "required" } });
    const { b, id } = await h.signUp();
    const old = await h.current(b);
    const before = h.db.session.filter((row) => row.userId === id).length;
    const r = await b.password(PASSWORD);
    expect(r.status).toBe(422);
    expect(r.json.code).toBe("SECOND_FACTOR_NOT_SET_UP");
    expect(r.setCookies).toEqual([]);
    expect(await h.current(b)).toEqual(old);
    expect(h.db.session.filter((row) => row.userId === id).length).toBe(before);
  });
});

describe("stepUpHandler: don't remember me", () => {
  /** The session cookie's `Max-Age`, or `null` for a browser-session cookie. */
  function maxAge(lines: readonly string[]): string | null {
    const line = lines.find((l) => l.startsWith("better-auth.session_token="));
    return /max-age=(\d+)/i.exec(line ?? "")?.[1] ?? null;
  }

  it("keeps a session that was not remembered not remembered, and a remembered one remembered", async () => {
    const h = host();
    const { b, email, uri } = await h.signUpWithTotp();
    // Signed in without "remember me".
    await b.auth("/sign-out");
    await b.auth("/sign-in/email", {
      email,
      password: PASSWORD,
      rememberMe: false,
    });
    const first = await b.auth("/two-factor/verify-totp", { code: totp(uri) });
    expect(maxAge(first.setCookies)).toBeNull();
    await b.password(PASSWORD);
    const stepped = await b.code(totp(uri));
    expect(stepped.status).toBe(200);
    expect(maxAge(stepped.setCookies)).toBeNull();

    const remembered = await h.signUpWithTotp();
    await remembered.b.password(PASSWORD);
    const again = await remembered.b.code(totp(remembered.uri));
    // better-auth's default session length, 7 days.
    expect(maxAge(again.setCookies)).toBe(String(7 * 24 * 60 * 60));
  });
});

describe("stepUpHandler: options", () => {
  it("defaults its base path, and refuses one under better-auth's", () => {
    const h = host();
    expect(h.stepUp.basePath).toBe("/api/auth-step-up");
    expect(stepUpHandler(h.auth, { basePath: "/step-up/" }).basePath).toBe(
      "/step-up",
    );
    for (const basePath of ["/api/auth", "/api/auth/step-up", "/", "step-up"]) {
      expect(() => stepUpHandler(h.auth, { basePath })).toThrow(ConfigError);
    }
  });

  it("refuses options of the wrong kind and a value that is not better-auth", () => {
    const h = host();
    const bad: unknown[] = [
      { revokePrevious: "yes" },
      { secondFactor: "always" },
      { trustedOrigins: "https://a.example" },
      { trustedOrigins: [1] },
    ];
    for (const options of bad) {
      expect(() =>
        stepUpHandler(h.auth, options as StepUpHandlerOptions),
      ).toThrow(ConfigError);
    }
    expect(() => stepUpHandler({} as unknown as typeof h.auth, {})).toThrow(
      ConfigError,
    );
  });
});

describe("sessionStepUp: challenge", () => {
  it("takes a URL as a string, or a function", () => {
    const h = host();
    const req = {} as BunRequest;
    expect(
      sessionStepUp(h.auth, {
        maxAge: "1m",
        challenge: "/security/step-up",
      }).challenge(req),
    ).toBe("/security/step-up");
    expect(
      sessionStepUp(h.auth, { maxAge: "1m", challenge: () => "/x" }).challenge(
        req,
      ),
    ).toBe("/x");
    for (const challenge of ["", "  ", 1, undefined]) {
      expect(() =>
        sessionStepUp(h.auth, {
          maxAge: "1m",
          challenge: challenge as string,
        }),
      ).toThrow(ConfigError);
    }
  });
});
