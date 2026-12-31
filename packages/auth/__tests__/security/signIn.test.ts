/**
 * `authSignInProfiles` (plan §8.3) under a real @bunnery/security
 * (`installSecurity`) in front of a real `betterAuth()`: a limit on the
 * `login` profile keyed by address and attempted username counts
 * better-auth's sign-ins per account, which needs both the route markers
 * and the username `identify()` reads from the body, while better-auth still
 * reads that body.
 */
import { describe, expect, it } from "bun:test";
import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter, BunRouter, ConfigError } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { generateRoutes } from "@bunnery/client/codegen";
import { createSecurity } from "@bunnery/security";
import type { SecurityIdentity, SecurityPolicy } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
import { phoneNumber, twoFactor, username } from "better-auth/plugins";
import { mountAuth } from "../../lib";
import {
  authSignInProfiles,
  DEFAULT_SIGN_IN_PROFILES,
} from "../../lib/security";
import { formPost, jsonPost, PASSWORD } from "../helpers";
import { makeAuthWithDb, signUp } from "./fixtures";

/** A secret of the length `createSecurity` asks for. */
const SECRET = "a-test-secret-of-at-least-thirty-two-bytes";

/** Two sign-ins a day per address and attempted account, on `login` routes only (a day, so no test straddles a window's edge). */
const POLICY: SecurityPolicy = {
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

/** An adapter with @bunnery/security installed, then (optionally) the markers, then better-auth. */
async function host(options: { markers?: boolean } = {}) {
  const { auth } = makeAuthWithDb();
  const signIn = authSignInProfiles(auth);
  const identities: (SecurityIdentity | undefined)[] = [];
  const security = createSecurity<BunRequest>({
    policy: POLICY,
    secret: SECRET,
    logger: () => {},
    identify: async (req) => {
      const found: SecurityIdentity | undefined = await signIn.identify(req);
      identities.push(found);
      return found;
    },
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  await installSecurity(app, security, { logger: () => {} });
  if (options.markers !== false) app.use(signIn.router);
  mountAuth(app, auth, { warn: false });
  /** A sign-in from one address. */
  const attempt = async (email: string, password: string) =>
    await app.fetch("/api/auth/sign-in/email", {
      ...jsonPost({ email, password }),
      remoteAddress: "203.0.113.7",
    });
  return { app, auth, signIn, identities, attempt };
}

describe("authSignInProfiles under bun-security", () => {
  it("counts better-auth's sign-ins per attempted account: the third wrong password for one account is refused, another account still signs in", async () => {
    const { app, attempt, identities } = await host();
    const alice = await signUp(app, "Alice");
    const bob = await signUp(app, "Bob");
    const statuses = [];
    for (let i = 0; i < 3; i++)
      statuses.push((await attempt(alice.email, "wrong")).status);
    expect(statuses).toEqual([401, 401, 429]);
    // Another account from the same address has its own count, and
    // better-auth still reads the body @bunnery/auth's identify() read first.
    const ok = await attempt(bob.email, PASSWORD);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { user: { email: string } }).user.email).toBe(
      bob.email,
    );
    expect(identities).toContainEqual({ username: alice.email });
    expect(identities).toContainEqual({ username: bob.email });
  }, 30_000);

  it("negative control: without the markers the limit never applies to better-auth's routes", async () => {
    const { app, attempt } = await host({ markers: false });
    const alice = await signUp(app, "Alice");
    const statuses = [];
    for (let i = 0; i < 4; i++)
      statuses.push((await attempt(alice.email, "wrong")).status);
    expect(statuses).toEqual([401, 401, 401, 401]);
  }, 30_000);

  it("identify(): the username on a login route from JSON or a form, the destination on an otp or reset route, nothing elsewhere", async () => {
    const { auth } = makeAuthWithDb();
    const signIn = authSignInProfiles(auth, {
      routes: {
        "/email-otp/send-verification-otp": "otp",
        "/sign-in/phone-number": "login",
        "/phone-number/send-otp": "otp",
      },
    });
    const app = new BunHttpAdapter(0, { logger: () => {} });
    const seen: unknown[] = [];
    app.use(async (req, _res, next) => {
      seen.push(await signIn.identify(req));
      next();
    });
    app.use(signIn.router);
    app.all("/{*rest}", (_req, res) => res.send("ok"));
    await app.fetch(
      "/api/auth/sign-in/email",
      jsonPost({ email: "a@example.test", password: "x" }),
    );
    await app.fetch(
      "/api/auth/sign-in/email",
      formPost({ email: "f@example.test", password: "x" }),
    );
    await app.fetch(
      "/api/auth/sign-in/phone-number",
      jsonPost({ phoneNumber: "+2348000000000", password: "x" }),
    );
    await app.fetch(
      "/api/auth/email-otp/send-verification-otp",
      jsonPost({ email: "o@example.test", type: "sign-in" }),
    );
    await app.fetch(
      "/api/auth/phone-number/send-otp",
      jsonPost({ phoneNumber: "+2348000000001" }),
    );
    await app.fetch(
      "/api/auth/request-password-reset",
      jsonPost({ email: "r@example.test", redirectTo: "/reset" }),
    );
    await app.fetch(
      "/api/auth/sign-up/email",
      jsonPost({ email: "s@example.test", password: "x" }),
    );
    await app.fetch("/api/auth/sign-in/email");
    await app.fetch(
      "/api/auth/sign-in/email",
      jsonPost(["not", "an", "object"]),
    );
    await app.fetch("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect(seen).toEqual([
      { username: "a@example.test" },
      { username: "f@example.test" },
      { username: "+2348000000000" },
      { destination: "o@example.test" },
      { destination: "+2348000000001" },
      { destination: "r@example.test" },
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("marks only the default routes the instance serves, under its base path; routes adds, changes and removes", () => {
    const plain = authSignInProfiles(makeAuthWithDb().auth);
    // better-auth's core serves the password-reset request; the
    // phone-number routes come only with its plugin.
    expect([...plain.routes]).toEqual([
      ["POST /api/auth/sign-in/email", "login"],
      ["POST /api/auth/request-password-reset", "reset"],
    ]);

    const { auth } = makeAuthWithDb({
      plugins: [
        username(),
        twoFactor(),
        phoneNumber({ sendOTP: async () => {} }),
      ],
    });
    expect([...authSignInProfiles(auth).routes]).toEqual([
      ["POST /api/auth/sign-in/email", "login"],
      ["POST /api/auth/sign-in/username", "login"],
      ["POST /api/auth/sign-in/phone-number", "login"],
      ["POST /api/auth/two-factor/verify-totp", "mfa"],
      ["POST /api/auth/two-factor/verify-otp", "mfa"],
      ["POST /api/auth/two-factor/verify-backup-code", "mfa"],
      ["POST /api/auth/phone-number/send-otp", "otp"],
      ["POST /api/auth/request-password-reset", "reset"],
    ]);
    const changed = authSignInProfiles(auth, {
      basePath: "/v1/auth/",
      routes: {
        "/sign-in/username": false,
        "/sign-in/phone-number": false,
        "/phone-number/send-otp": false,
        "two-factor/verify-totp": "login",
        "/phone-number/request-password-reset": "reset",
      },
    });
    expect([...changed.routes]).toEqual([
      ["POST /v1/auth/sign-in/email", "login"],
      ["POST /v1/auth/two-factor/verify-totp", "login"],
      ["POST /v1/auth/two-factor/verify-otp", "mfa"],
      ["POST /v1/auth/two-factor/verify-backup-code", "mfa"],
      ["POST /v1/auth/request-password-reset", "reset"],
      ["POST /v1/auth/phone-number/request-password-reset", "reset"],
    ]);
    expect(Object.keys(DEFAULT_SIGN_IN_PROFILES)).toContain(
      "/email-otp/send-verification-otp",
    );
  });

  it("leaves the markers out of the OpenAPI document and the typed client, with no warning for them", () => {
    const app = new BunRouter();
    app.use(authSignInProfiles(makeAuthWithDb().auth).router);
    app.get("/health", (_req, res) => res.json({ ok: true }));
    const { document, warnings } = generateOpenApi(app, {
      title: "API",
      version: "1",
    });
    expect(Object.keys(document.paths ?? {})).toEqual(["/health"]);
    expect(
      warnings.filter((warning) => warning.message.includes("no responses")),
    ).toHaveLength(1);
    // /health declares no responses either: its warning is the one left.
    const { code } = generateRoutes(document);
    expect(code).toContain("GET /health");
    expect(code).not.toContain("/api/auth/");
  });

  it("refuses an unknown profile name, a root base path, and what is not an instance", () => {
    const { auth } = makeAuthWithDb();
    expect(() =>
      authSignInProfiles(auth, {
        routes: { "/sign-in/email": "admin" as never },
      }),
    ).toThrow(ConfigError);
    expect(() => authSignInProfiles(auth, { basePath: "/" })).toThrow(
      ConfigError,
    );
    expect(() => authSignInProfiles({} as never)).toThrow(ConfigError);
  });
});

/**
 * The phone-number and password-reset defaults (the user's decision,
 * 2026-12-02), each under a real @bunnery/security: a limit of two a day on the
 * route's profile, keyed by address and the field its `identify()` gives,
 * refuses the third request for one account or destination, and not a
 * fourth for another; without the markers (the negative control) it never
 * applies.
 */
describe("authSignInProfiles' phone-number and reset routes under bun-security", () => {
  /** One default route: its path, profile, the identity field it keys on, and a body for one account or destination. */
  interface RouteCase {
    readonly path: string;
    readonly profile: "login" | "otp" | "reset";
    readonly field: "username" | "destination";
    /** What better-auth answers a request the limit lets through (no such account: a wrong sign-in, a reset it does not reveal). */
    readonly answer: number;
    readonly body: (who: string) => Record<string, string>;
  }
  const CASES: readonly RouteCase[] = [
    {
      path: "/sign-in/phone-number",
      profile: "login",
      field: "username",
      answer: 401,
      body: (who) => ({ phoneNumber: who, password: "wrong-password" }),
    },
    {
      path: "/phone-number/send-otp",
      profile: "otp",
      field: "destination",
      answer: 200,
      body: (who) => ({ phoneNumber: who }),
    },
    {
      path: "/request-password-reset",
      profile: "reset",
      field: "destination",
      answer: 200,
      body: (who) => ({
        email: `${who.slice(1)}@example.test`,
        redirectTo: "/reset",
      }),
    },
  ];

  /** @bunnery/security with a two-a-day limit on `c`'s profile, then (optionally) the markers, then better-auth with the phone-number plugin. */
  async function routeHost(c: RouteCase, markers: boolean) {
    const sent: string[] = [];
    const { auth } = makeAuthWithDb({
      plugins: [
        phoneNumber({ sendOTP: ({ phoneNumber: to }) => void sent.push(to) }),
      ],
      emailAndPassword: {
        sendResetPassword: async ({ user }) => void sent.push(user.email),
      },
    });
    const signIn = authSignInProfiles(auth);
    expect(signIn.routes.get(`POST /api/auth${c.path}`)).toBe(c.profile);
    const security = createSecurity<BunRequest>({
      policy: {
        limits: [
          {
            id: `test.${c.profile}`,
            limit: 2,
            window: "1d",
            key: ["ip", c.field],
            profile: c.profile,
          },
        ],
      },
      secret: SECRET,
      logger: () => {},
      identify: signIn.identify,
    });
    const app = new BunHttpAdapter(0, { logger: () => {} });
    await installSecurity(app, security, { logger: () => {} });
    if (markers) app.use(signIn.router);
    mountAuth(app, auth, { warn: false });
    const post = async (who: string) =>
      (
        await app.fetch(`/api/auth${c.path}`, {
          ...jsonPost(c.body(who)),
          remoteAddress: "203.0.113.9",
        })
      ).status;
    return { post, sent };
  }

  for (const c of CASES) {
    it(`${c.path} is marked ${c.profile}: the third request for one ${c.field} is refused, another still passes`, async () => {
      const { post, sent } = await routeHost(c, true);
      const statuses = [];
      for (let i = 0; i < 3; i++) statuses.push(await post("+2348000000010"));
      expect(statuses).toEqual([c.answer, c.answer, 429]);
      // better-auth still read the body identify() read first: the OTP went
      // to the number given (the refused third request sent nothing).
      if (c.path === "/phone-number/send-otp") {
        expect(sent).toEqual(["+2348000000010", "+2348000000010"]);
      }
      expect(await post("+2348000000011")).not.toBe(429);
    }, 30_000);

    it(`negative control: without the markers the ${c.profile} limit never applies to ${c.path}`, async () => {
      const { post } = await routeHost(c, false);
      const statuses = [];
      for (let i = 0; i < 4; i++) statuses.push(await post("+2348000000010"));
      expect(statuses).not.toContain(429);
    }, 30_000);
  }
});
