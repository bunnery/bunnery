/**
 * `describeAuth()` and `describeAuthHandler()` of `@bunnery/auth/ui`: what a
 * sign-in page should show, read from the app's own better-auth instance,
 * with no secret in it, and the warnings about what a page cannot make safe
 * on its own.
 *
 * ```bash
 * bun 09-ui/describe.ts
 * ```
 *
 * - The description says which sign-in methods and providers work, the
 *   sign-up fields, the password rules, two-factor and better-auth's
 *   `captcha` plugin (its site key, never its secret).
 * - A plain `user.additionalFields` field with a zod validator is described
 *   with its rules (`enforced: true`); one without a validator is
 *   `enforced: false`, and warned about.
 * - `describeAuthHandler(auth, { authBase })` serves the same JSON for
 *   pages on another origin, `Cache-Control: no-store`.
 * - The warnings: `account-enumeration`, `error-page`,
 *   `reset-without-sender`, `field-without-placeholder`,
 *   `unvalidated-field`, each once per instance; and
 *   `change-email-without-sender`, with which the account page does not
 *   offer to change the e-mail address (better-auth would refuse it).
 */
import { describeAuth, describeAuthHandler } from "@bunnery/auth/ui";
import { BunHttpAdapter, createTestLogger, noopLogger } from "@bunnery/common";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { captcha, twoFactor } from "better-auth/plugins";
import { z } from "zod";
import { sharedOptions } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("describeAuth(): what a sign-in page should show");

/** A placeholder, never a real key: the example checks it never leaves the server. */
const CAPTCHA_SECRET = "captcha-secret-placeholder-not-a-real-key";
const memory = () =>
  memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
    twoFactor: [],
  });

const auth = betterAuth({
  ...sharedOptions(memory()),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    requireEmailVerification: true,
  },
  socialProviders: {
    github: {
      clientId: "github-client-id-placeholder",
      clientSecret: "github-secret-placeholder",
    },
  },
  user: {
    additionalFields: {
      company: {
        type: "string",
        required: false,
        validator: { input: z.string().min(2).max(80) },
      },
      nickname: { type: "string", required: false },
    },
  },
  plugins: [
    twoFactor({ issuer: "Acme" }),
    captcha({
      provider: "cloudflare-turnstile",
      secretKey: CAPTCHA_SECRET,
    }),
  ],
});

/* ------------------------------------------------------------------ */
step("The description");

const { logger, events } = createTestLogger();
const description = await describeAuth(auth, { logger });
show("signIn", description.signIn);
check(
  "e-mail and password, and GitHub",
  description.signIn.social.some((provider) => provider.id === "github"),
  description.signIn,
);
checkEqual("the password's own minimum", description.password.minLength, 12);
checkEqual(
  "sign-up needs e-mail verification",
  description.signUp.verifyEmail,
  true,
);
checkEqual(
  "two-factor, with its issuer",
  [description.twoFactor?.enabled, description.twoFactor?.issuer],
  [true, "Acme"],
);
checkEqual(
  "the captcha plugin's provider",
  description.captcha?.provider,
  "cloudflare-turnstile",
);
const json = JSON.stringify(description);
check("its secret key is nowhere in it", !json.includes(CAPTCHA_SECRET));
check(
  "nor GitHub's client secret",
  !json.includes("github-secret-placeholder"),
);
check("frozen", Object.isFrozen(description));
checkEqual(
  "computed once per instance",
  await describeAuth(auth, { logger }),
  description,
);

/* ------------------------------------------------------------------ */
step("Fields declared the plain way");

const fields = Object.fromEntries(
  description.signUp.fields.map((field) => [field.name, field]),
);
checkEqual(
  "a zod validator's rules, enforced",
  [
    fields.company?.enforced,
    fields.company?.minLength,
    fields.company?.maxLength,
    fields.company?.label,
  ],
  [true, 2, 80, "Company"],
);
checkEqual("no validator: enforced false", fields.nickname?.enforced, false);

/* ------------------------------------------------------------------ */
step("The warnings, once per instance");

const warned = events
  .filter((event) => event.level === "warn")
  .map((event) => event.fields?.warning);
show("warnings", warned);
checkEqual(
  "unvalidated-field names nickname alone",
  events
    .filter((event) => event.fields?.warning === "unvalidated-field")
    .map((event) => event.fields?.field),
  ["nickname"],
);
check(
  "field-without-placeholder",
  warned.includes("field-without-placeholder"),
  warned,
);
check(
  "error-page: onAPIError.errorURL is not set",
  warned.includes("error-page"),
  warned,
);
check(
  "reset-without-sender: no sendResetPassword",
  warned.includes("reset-without-sender"),
  warned,
);
check(
  "no account-enumeration: verification is required",
  !warned.includes("account-enumeration"),
  warned,
);

const open = betterAuth({
  ...sharedOptions(memory()),
  onAPIError: { throw: true, errorURL: "https://app.example.test/auth/error" },
  emailAndPassword: { enabled: true, sendResetPassword: async () => {} },
});
const second = createTestLogger();
await describeAuth(open, { logger: second.logger });
const openWarned = second.events.map((event) => event.fields?.warning);
checkEqual(
  "sign-up that reveals who has an account: account-enumeration, alone",
  openWarned,
  ["account-enumeration"],
);

// Changing the e-mail address needs a sender: better-auth confirms the new
// address by e-mail, and without one refuses the change.
const quietUrls = {
  ...sharedOptions(memory()),
  onAPIError: { throw: true, errorURL: "https://app.example.test/auth/error" },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    sendResetPassword: async () => {},
  },
};
const unsent = createTestLogger();
const changeUnsent = await describeAuth(
  betterAuth({ ...quietUrls, user: { changeEmail: { enabled: true } } }),
  { logger: unsent.logger },
);
checkEqual(
  "user.changeEmail without sendVerificationEmail: not offered, and warned",
  [
    changeUnsent.account.changeEmail,
    unsent.events.map((event) => event.fields?.warning),
  ],
  [false, ["change-email-without-sender"]],
);
const changeSent = await describeAuth(
  betterAuth({
    ...quietUrls,
    user: { changeEmail: { enabled: true } },
    emailVerification: { sendVerificationEmail: async () => {} },
  }),
  { logger: noopLogger },
);
checkEqual(
  "with a sender the account page offers it",
  changeSent.account.changeEmail,
  true,
);

/* ------------------------------------------------------------------ */
step("describeAuthHandler(), for pages on another origin");

const app = new BunHttpAdapter(0, { logger: noopLogger });
app.get(
  "/auth/config.json",
  describeAuthHandler(auth, {
    authBase: "https://id.example.test/api/auth",
    logger: noopLogger,
  }),
);
const served = await app.fetch("/auth/config.json");
checkEqual("200 JSON", served.status, 200);
checkEqual(
  "Cache-Control: no-store",
  served.headers.get("cache-control"),
  "no-store",
);
const body = (await served.json()) as { authBase: string };
checkEqual(
  "the authBase it was given",
  body.authBase,
  "https://id.example.test/api/auth",
);
checkEqual(
  "HEAD too",
  (await app.fetch("/auth/config.json", { method: "HEAD" })).status,
  200,
);

summary();
