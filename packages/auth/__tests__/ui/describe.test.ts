/**
 * `describeAuth()`: what each instance serves, read from its options, over a
 * table of instances (each plugin on and off, social providers, verification
 * on and off, sign-up off, `freshAge`); its warnings, once each; its cache;
 * and `describeAuthHandler`.
 */
import type { BetterAuthOptions } from "better-auth";
import type { AuthUiDescription } from "../../lib/ui";
import { passkey } from "@better-auth/passkey";
import { BunRouter, createTestLogger } from "@bunnery/common";
import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  captcha,
  emailOTP,
  genericOAuth,
  lastLoginMethod,
  magicLink,
  organization,
  phoneNumber,
  twoFactor,
  username,
} from "better-auth/plugins";
import { z } from "zod";
import { describeAuth, describeAuthHandler } from "../../lib/ui";
import { DEFAULT_CLIENT_IP_HEADER } from "../../lib";

const noop = async (): Promise<void> => {};

/** A fresh instance with `overrides` over quiet, recommended settings. */
function make(overrides: Partial<BetterAuthOptions> = {}) {
  return betterAuth({
    baseURL: "http://localhost",
    secret: "x".repeat(40),
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    logger: { disabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: true, errorURL: "/auth/error" },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: noop,
    },
    ...overrides,
  });
}

/** Describes `auth` quietly, returning the description and the warnings logged. */
async function described(auth: ReturnType<typeof make>) {
  const { logger, events } = createTestLogger();
  const description = await describeAuth(auth, { logger });
  const warnings = events
    .filter((event) => event.level === "warn")
    .map((event) => String(event.fields?.warning));
  return { description, warnings, events };
}

describe("describeAuth: the ways in", () => {
  test("e-mail and password alone", async () => {
    const { description } = await described(make());
    expect(description.version).toBe(1);
    expect(description.authBase).toBe("/api/auth");
    expect(description.signIn).toEqual({
      email: true,
      username: false,
      phone: false,
      magicLink: false,
      emailCode: false,
      passkey: false,
      social: [],
      lastMethodCookie: null,
    });
    expect(description.signUp).toEqual({
      enabled: true,
      verifyEmail: true,
      fields: [],
    });
    expect(description.password).toEqual({
      minLength: 8,
      maxLength: 128,
      reset: true,
    });
    expect(description.twoFactor.enabled).toBe(false);
    expect(description.organization).toEqual({
      enabled: false,
      allowCreate: false,
    });
    expect(description.captcha).toBeNull();
  });

  test("every plugin a sign-in page shows", async () => {
    const { description } = await described(
      make({
        socialProviders: {
          github: { clientId: "id", clientSecret: "secret" },
          google: { clientId: "id", clientSecret: "secret" },
        },
        emailVerification: { sendVerificationEmail: noop },
        user: { changeEmail: { enabled: true }, deleteUser: { enabled: true } },
        session: { freshAge: 600 },
        emailAndPassword: {
          enabled: true,
          minPasswordLength: 10,
          maxPasswordLength: 64,
          sendResetPassword: noop,
          requireEmailVerification: true,
        },
        plugins: [
          twoFactor({ issuer: "Example", otpOptions: { sendOTP: noop } }),
          passkey(),
          magicLink({ sendMagicLink: noop }),
          emailOTP({ sendVerificationOTP: noop }),
          phoneNumber({ sendOTP: noop }),
          username(),
          organization({ allowUserToCreateOrganization: false }),
          lastLoginMethod({ cookieName: "last-way-in" }),
          genericOAuth({
            config: [
              {
                providerId: "staff",
                clientId: "id",
                clientSecret: "secret",
                authorizationUrl: "http://localhost/oauth/authorize",
                tokenUrl: "http://localhost/oauth/token",
              },
            ],
          }),
        ],
      }),
    );
    expect(description.signIn).toEqual({
      email: true,
      username: true,
      phone: true,
      magicLink: true,
      emailCode: true,
      passkey: true,
      // better-auth puts generic OAuth's providers ahead of the built-in ones.
      social: [
        { id: "staff", name: "staff", kind: "oauth2" },
        { id: "github", name: "GitHub", kind: "social" },
        { id: "google", name: "Google", kind: "social" },
      ],
      lastMethodCookie: "last-way-in",
    });
    expect(description.password).toEqual({
      minLength: 10,
      maxLength: 64,
      reset: true,
    });
    expect(description.emailVerification).toEqual({
      enabled: true,
      resend: true,
    });
    expect(description.twoFactor).toEqual({
      enabled: true,
      otp: true,
      backupCodes: true,
      issuer: "Example",
    });
    expect(description.account).toEqual({
      profileFields: [],
      changeEmail: true,
      deleteUser: true,
      linkSocial: true,
      passkeys: true,
      freshAgeSeconds: 600,
    });
    expect(description.organization).toEqual({
      enabled: true,
      allowCreate: false,
    });
  });

  test("the last-login-method plugin's default cookie, and two-factor without a code sender", async () => {
    const { description } = await described(
      make({ plugins: [lastLoginMethod(), twoFactor()] }),
    );
    expect(description.signIn.lastMethodCookie).toBe(
      "better-auth.last_used_login_method",
    );
    expect(description.twoFactor).toEqual({
      enabled: true,
      otp: false,
      backupCodes: true,
      issuer: null,
    });
  });

  test("sign-up off, verification off, no reset sender, no e-mail at all", async () => {
    const closed = await described(
      make({
        emailAndPassword: {
          enabled: true,
          disableSignUp: true,
          requireEmailVerification: true,
          sendResetPassword: noop,
        },
      }),
    );
    expect(closed.description.signUp.enabled).toBe(false);
    const open = await described(make({ emailAndPassword: { enabled: true } }));
    expect(open.description.signUp).toMatchObject({
      enabled: true,
      verifyEmail: false,
    });
    expect(open.description.password.reset).toBe(false);
    const none = await described(
      make({
        emailAndPassword: { enabled: false },
        socialProviders: { github: { clientId: "id", clientSecret: "s" } },
      }),
    );
    expect(none.description.signIn.email).toBe(false);
    expect(none.description.signUp.enabled).toBe(false);
    expect(none.description.password.reset).toBe(false);
  });

  test("the captcha plugin: its provider, site key and endpoints, never its secret", async () => {
    const { description } = await described(
      make({
        plugins: [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: "captcha-secret-not-real",
          }),
        ],
      }),
    );
    expect(description.captcha).toEqual({
      provider: "cloudflare-turnstile",
      siteKey: null,
      action: null,
      endpoints: [
        "/sign-up/email",
        "/sign-in/email",
        "/request-password-reset",
      ],
    });
    const custom = await described(
      make({
        plugins: [
          captcha({
            provider: "google-recaptcha",
            secretKey: "captcha-secret-not-real",
            siteKey: "site-key-public",
            endpoints: ["/sign-up/email"],
          } as Parameters<typeof captcha>[0]),
        ],
      }),
    );
    expect(custom.description.captcha).toEqual({
      provider: "google-recaptcha",
      siteKey: "site-key-public",
      action: null,
      endpoints: ["/sign-up/email"],
    });
  });

  test("the captcha plugin's expected action is the widget's action", async () => {
    const turnstile = await described(
      make({
        plugins: [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: "captcha-secret-not-real",
            expectedAction: "sign_in",
          }),
        ],
      }),
    );
    expect(turnstile.description.captcha?.action).toBe("sign_in");
    const recaptcha = await described(
      make({
        plugins: [
          captcha({
            provider: "google-recaptcha",
            secretKey: "captcha-secret-not-real",
            expectedAction: "login/v3",
          }),
        ],
      }),
    );
    expect(recaptcha.description.captcha?.action).toBe("login/v3");
    // hCaptcha's options have no expected action.
    const hcaptcha = await described(
      make({
        plugins: [
          captcha({
            provider: "hcaptcha",
            secretKey: "captcha-secret-not-real",
          }),
        ],
      }),
    );
    expect(hcaptcha.description.captcha?.action).toBeNull();
  });

  test("an organisation plugin with default options lets users create one", async () => {
    const { description } = await described(
      make({ plugins: [organization()] }),
    );
    expect(description.organization).toEqual({
      enabled: true,
      allowCreate: true,
    });
  });

  test("account linking switched off hides linking", async () => {
    const { description } = await described(
      make({
        socialProviders: { github: { clientId: "id", clientSecret: "s" } },
        account: { accountLinking: { enabled: false } },
      }),
    );
    expect(description.account.linkSocial).toBe(false);
  });

  test("authBase: the instance's base path by default, or the one given", async () => {
    const auth = make({ basePath: "/v1/auth", baseURL: "http://localhost" });
    expect((await describeAuth(auth, { warn: false })).authBase).toBe(
      "/v1/auth",
    );
    expect(
      (
        await describeAuth(auth, {
          warn: false,
          authBase: "https://id.example.com/api/auth/",
        })
      ).authBase,
    ).toBe("https://id.example.com/api/auth");
    for (const bad of [
      "api/auth",
      "//evil.example",
      "javascript:alert(1)",
      42,
    ]) {
      expect(() => describeAuth(auth, { authBase: bad as string })).toThrow(
        "describeAuth(): authBase must be a path starting with / or an http(s) URL",
      );
    }
  });

  test("refuses what is not a better-auth instance", () => {
    expect(() => describeAuth({} as never)).toThrow(
      "describeAuth(): auth must be the instance betterAuth({...}) returns",
    );
  });
});

describe("describeAuth: fields declared the plain way", () => {
  const auth = make({
    user: {
      additionalFields: {
        companyName: { type: "string", required: false, input: true },
        plan: { type: ["free", "team"], required: true, defaultValue: "free" },
        seats: { type: "number", required: false },
        marketing: { type: "boolean", required: false, defaultValue: false },
        handle: {
          type: "string",
          required: false,
          validator: {
            input: z
              .string()
              .min(3)
              .max(20)
              .regex(/^[a-z0-9-]+$/),
          },
        },
        contact: { type: "string", validator: { input: z.email() } },
        level: { type: "number", validator: { input: z.int().min(1).max(9) } },
        internalScore: { type: "number", required: false, input: false },
        hidden: { type: "string", returned: false },
        tags: { type: "string[]" },
        starts: { type: "date", defaultValue: () => new Date() },
      },
    },
  });

  test("each type, its required and default, and input/returned", async () => {
    const { description } = await described(auth);
    const byName = Object.fromEntries(
      description.signUp.fields.map((field) => [field.name, field]),
    );
    expect(Object.keys(byName)).toEqual([
      "companyName",
      "plan",
      "seats",
      "marketing",
      "handle",
      "contact",
      "level",
      "hidden",
      "starts",
    ]);
    expect(byName.companyName).toMatchObject({
      type: "text",
      label: "Company name",
      placeholder: null,
      required: false,
      enforced: false,
      profile: "edit",
    });
    expect(byName.plan).toMatchObject({
      type: "select",
      required: true,
      defaultValue: "free",
      options: [
        { value: "free", label: "free" },
        { value: "team", label: "team" },
      ],
    });
    expect(byName.seats).toMatchObject({ type: "number", enforced: false });
    expect(byName.marketing).toMatchObject({
      type: "boolean",
      defaultValue: false,
    });
    expect(byName.handle).toMatchObject({
      type: "text",
      minLength: 3,
      maxLength: 20,
      pattern: "^[a-z0-9-]+$",
      enforced: true,
      messages: {
        minLength: "Use at least 3 characters.",
        maxLength: "Use 20 characters or fewer.",
      },
    });
    expect(byName.contact).toMatchObject({
      type: "email",
      placeholder: "you@example.com",
      enforced: true,
    });
    expect(byName.level).toMatchObject({
      type: "integer",
      min: 1,
      max: 9,
      placeholder: "1",
      enforced: true,
    });
    expect(byName.hidden).toMatchObject({ profile: false });
    expect(byName.starts).toMatchObject({ type: "date", defaultValue: null });
    expect(
      description.account.profileFields.map((field) => field.name),
    ).not.toContain("hidden");
  });

  test("warns per field: no validator, no placeholder", async () => {
    const { warnings, events } = await described(
      make({
        user: {
          additionalFields: {
            company: { type: "string" },
            seats: { type: "number" },
          },
        },
      }),
    );
    expect(
      warnings.filter((kind) => kind === "unvalidated-field"),
    ).toHaveLength(2);
    expect(
      warnings.filter((kind) => kind === "field-without-placeholder"),
    ).toHaveLength(2);
    const unvalidated = events.find(
      (event) => event.fields?.warning === "unvalidated-field",
    );
    expect(unvalidated?.message).toBe(
      '@bunnery/auth: the user field "company" has no validator, so better-auth stores whatever value a client sends (a string for a number, a value outside its list). Declare it with authFields() from @bunnery/auth/fields, or give it a validator.',
    );
  });
});

describe("describeAuth: warnings, once each", () => {
  test("a configuration a sign-in page cannot make safe", async () => {
    const { warnings, events } = await described(
      make({
        onAPIError: { throw: true },
        emailAndPassword: { enabled: true },
      }),
    );
    expect(warnings.sort()).toEqual([
      "account-enumeration",
      "error-page",
      "reset-without-sender",
    ]);
    expect(events.map((event) => event.message).sort()).toEqual([
      "@bunnery/auth: emailAndPassword.sendResetPassword is not set, so nobody can reset a forgotten password and the sign-in pages offer no forgot-password link. Give it a function that e-mails the url it is handed.",
      "@bunnery/auth: onAPIError.errorURL is not set, so a failed social sign-in or an expired link lands on better-auth's own error page. Point it at the sign-in UI's error page (authUiLinks(...).error from @bunnery/ui/auth).",
      "@bunnery/auth: sign-up is on and e-mail verification is not required, so signing up with an address already in use answers that it is taken: anyone can learn who has an account. Set emailAndPassword: { requireEmailVerification: true } in betterAuth({...}), and the sign-up page says the same thing either way.",
    ]);
  });

  test("user.changeEmail without a sender: the change is offered only where better-auth makes it, and warned", async () => {
    // No sender: better-auth refuses every change, so the page leaves it out.
    const bare = await described(
      make({ user: { changeEmail: { enabled: true } } }),
    );
    expect(bare.description.account.changeEmail).toBe(false);
    expect(bare.warnings).toEqual(["change-email-without-sender"]);
    expect(bare.events[0]?.message).toBe(
      "@bunnery/auth: user.changeEmail is on but emailVerification.sendVerificationEmail is not set, so better-auth refuses every change of address and the account page leaves the change out. Give sendVerificationEmail a function that e-mails the url it is handed.",
    );
    // An unconfirmed address changes at once: offered, a confirmed one refused.
    const unconfirmed = await described(
      make({
        user: {
          changeEmail: { enabled: true, updateEmailWithoutVerification: true },
        },
      }),
    );
    expect(unconfirmed.description.account.changeEmail).toBe(true);
    expect(unconfirmed.warnings).toEqual(["change-email-without-sender"]);
    expect(unconfirmed.events[0]?.message).toBe(
      "@bunnery/auth: user.changeEmail is on but emailVerification.sendVerificationEmail is not set, so better-auth changes an unconfirmed address at once and refuses to change a confirmed one, which the account page then says it cannot do. Give sendVerificationEmail a function that e-mails the url it is handed.",
    );
    // The control: with a sender it is offered, and nothing is said.
    const sent = await described(
      make({
        user: { changeEmail: { enabled: true } },
        emailVerification: { sendVerificationEmail: noop },
      }),
    );
    expect(sent.description.account.changeEmail).toBe(true);
    expect(sent.warnings).toEqual([]);
  });

  test("the description matches better-auth: without a sender, /change-email answers 400", async () => {
    const auth = make({
      user: { changeEmail: { enabled: true } },
      emailAndPassword: { enabled: true, sendResetPassword: noop },
    });
    const origin = {
      "content-type": "application/json",
      origin: "http://localhost",
    };
    const signUp = await auth.handler(
      new Request("http://localhost/api/auth/sign-up/email", {
        method: "POST",
        headers: origin,
        body: JSON.stringify({
          email: "jane@example.com",
          password: "a-long-password-1",
          name: "Jane",
        }),
      }),
    );
    const cookie = signUp.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    const change = await auth.handler(
      new Request("http://localhost/api/auth/change-email", {
        method: "POST",
        headers: { ...origin, cookie },
        body: JSON.stringify({ newEmail: "jane.doe@example.com" }),
      }),
    );
    // The message @bunnery/ui's account page reads to say why.
    expect([change.status, await change.json()]).toEqual([
      400,
      { message: "Verification email isn't enabled" },
    ]);
    expect((await described(auth)).description.account.changeEmail).toBe(false);
  });

  test("the recommended configuration draws none", async () => {
    expect((await described(make())).warnings).toEqual([]);
  });

  test("warn: false draws none, and warn must be a boolean", async () => {
    const { logger, events } = createTestLogger();
    await describeAuth(make({ onAPIError: { throw: true } }), {
      logger,
      warn: false,
    });
    expect(events).toHaveLength(0);
    expect(() =>
      describeAuth(make(), { warn: "yes" as unknown as boolean }),
    ).toThrow("describeAuth(): warn must be a boolean");
  });
});

describe("describeAuth: computed once", () => {
  test("the same promise per instance and authBase, its description frozen", async () => {
    const auth = make();
    const { logger, events } = createTestLogger();
    const first = describeAuth(auth, { logger });
    const second = describeAuth(auth, { logger });
    expect(second).toBe(first);
    const description: AuthUiDescription = await first;
    expect(Object.isFrozen(description)).toBe(true);
    expect(Object.isFrozen(description.signIn.social)).toBe(true);
    expect(describeAuth(auth, { authBase: "/other" })).not.toBe(first);
    expect(describeAuth(make())).not.toBe(first);
    expect(events).toHaveLength(0);
  });

  test("a failed build is retried on the next call", async () => {
    const auth = make();
    let fail = true;
    const real = auth.$context;
    Object.defineProperty(auth, "$context", {
      get: () => (fail ? Promise.reject(new Error("context failed")) : real),
    });
    await expect(describeAuth(auth, { warn: false })).rejects.toThrow(
      "context failed",
    );
    fail = false;
    expect((await describeAuth(auth, { warn: false })).version).toBe(1);
  });
});

describe("describeAuthHandler", () => {
  test("answers GET and HEAD with the description, no-store, and passes other methods on", async () => {
    const auth = make();
    const router = new BunRouter();
    router.get("/config.json", describeAuthHandler(auth, { warn: false }));
    router.post(
      "/config.json",
      describeAuthHandler(auth, { warn: false }),
      (_req, res) => {
        res.status(405).send("next");
      },
    );
    const got = await router.fetch("/config.json");
    expect(got.status).toBe(200);
    expect(got.headers.get("cache-control")).toBe("no-store");
    expect(got.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    expect(await got.json()).toEqual(
      JSON.parse(JSON.stringify(await describeAuth(auth, { warn: false }))),
    );
    const head = await router.fetch("/config.json", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const posted = await router.fetch("/config.json", { method: "POST" });
    expect(await posted.text()).toBe("next");
  });

  test("a failure is logged and answered 500", async () => {
    const auth = make();
    const { logger, events } = createTestLogger();
    const handler = describeAuthHandler(auth, { logger, warn: false });
    await describeAuth(auth, { logger, warn: false });
    // A later instance whose context fails, behind the same handler shape.
    const broken = make();
    Object.defineProperty(broken, "$context", {
      get: () => Promise.reject(new Error("context failed")),
    });
    const failing = describeAuthHandler(broken, { logger, warn: false });
    const router = new BunRouter();
    router.get("/ok", handler);
    router.get("/broken", failing);
    expect((await router.fetch("/ok")).status).toBe(200);
    const answer = await router.fetch("/broken");
    expect(answer.status).toBe(500);
    expect(answer.headers.get("content-type")).toStartWith(
      "application/problem+json",
    );
    expect(events.map((event) => event.message)).toContain(
      "describeAuthHandler could not describe the instance",
    );
  });

  test("refuses a bad option at once", () => {
    expect(() => describeAuthHandler(make(), { authBase: "nope" })).toThrow(
      "describeAuth(): authBase must be a path starting with / or an http(s) URL",
    );
  });
});
