/**
 * A CAPTCHA after failed sign-ins on better-auth, by @bunnery/security:
 * `authSignInProfiles(auth)` marks better-auth's routes (`login`, `reset`,
 * and sign-up with `routes`), and a CAPTCHA rule asks per attempted account.
 * Then the `double-captcha` warning, when better-auth's own `captcha`
 * plugin verifies the same token. Run through the adapter's `fetch()`.
 *
 * ```bash
 * bun 04-security/captcha.ts
 * ```
 *
 * - `require: { afterFailures: 2, by: "username" }`: after two wrong
 *   passwords for one account, its sign-ins are refused with a `403` that
 *   names the challenge; another account from the same address still
 *   signs in without one.
 * - The token goes in `x-captcha-response` (with `x-captcha-provider`),
 *   the header better-auth's own `captcha` plugin reads, so a client keeps
 *   working when the app moves from the plugin to @bunnery/security.
 * - With both on the same route, the first verification spends the token
 *   and the plugin refuses it: @bunnery/auth warns `double-captcha`, once
 *   per path.
 */
import type { BunRequest } from "@bunnery/common";
import type { PowChallengeData } from "@bunnery/security/challenge";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter, createTestLogger, noopLogger } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import {
  captchaProviders,
  powChallenge,
  solvePowChallenge,
} from "@bunnery/security/challenge";
import { installSecurity } from "@bunnery/security/http";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { captcha } from "better-auth/plugins";
import { jsonPost, ORIGIN, PASSWORD, sharedOptions } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("A CAPTCHA after failed sign-ins, on better-auth");

/** What a CAPTCHA refusal holds: its code, and the widgets that would do. */
interface Refusal {
  code: string;
  captcha: { providers: { provider: string; data: PowChallengeData }[] };
}

/** An app: @bunnery/security in front of better-auth, with `plugins` on the instance. */
async function host(plugins: Parameters<typeof betterAuth>[0]["plugins"] = []) {
  const { logger, events } = createTestLogger();
  const auth = betterAuth({
    ...sharedOptions(
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    ),
    rateLimit: { enabled: false },
    plugins,
  });
  const signIn = authSignInProfiles(auth, {
    routes: { "/sign-up/email": "signup" },
  });
  const security = createSecurity<BunRequest>({
    policy: {
      internal: false,
      captcha: {
        rules: [
          {
            id: "sign-in-captcha",
            profile: "login",
            provider: "pow",
            require: {
              afterFailures: 2,
              window: "15m",
              by: "username",
              for: "15m",
            },
          },
        ],
      },
    },
    secret: "a-secret-for-the-example-of-32-bytes-or-more",
    logger: noopLogger,
    identify: async (req) => await signIn.identify(req),
    captcha: captchaProviders({
      pow: powChallenge({
        secret: "pow-secret-for-the-example-0123456789",
        maxNumber: 2_000,
      }),
    }),
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  await installSecurity(app, security, { logger: noopLogger });
  app.use(signIn.router);
  mountAuth(app, auth, { logger });
  for (const [email, name] of [
    ["ada@example.com", "Ada"],
    ["bob@example.com", "Bob"],
  ] as const) {
    await auth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
  }
  const signInAs = (
    email: string,
    password: string,
    headers?: Record<string, string>,
  ) =>
    app.fetch(
      `${ORIGIN}/api/auth/sign-in/email`,
      jsonPost({ email, password }, headers),
    );
  return { app, signIn, signInAs, events };
}

/* ------------------------------------------------------------------ */
step("The routes authSignInProfiles() marks");

const site = await host();
show("routes", Object.fromEntries(site.signIn.routes));
checkEqual(
  "sign-in is login",
  site.signIn.routes.get("POST /api/auth/sign-in/email"),
  "login",
);
checkEqual(
  "a password reset request is reset",
  site.signIn.routes.get("POST /api/auth/request-password-reset"),
  "reset",
);
checkEqual(
  "sign-up, given in routes, is signup",
  site.signIn.routes.get("POST /api/auth/sign-up/email"),
  "signup",
);

/* ------------------------------------------------------------------ */
step("Two wrong passwords for one account, then a CAPTCHA");

for (let i = 1; i <= 2; i++) {
  checkEqual(
    `wrong password ${i}: 401`,
    (await site.signInAs("ada@example.com", "not the password")).status,
    401,
  );
}
const asked = await site.signInAs("ada@example.com", PASSWORD);
checkEqual("the right password now: 403", asked.status, 403);
const refusal = (await asked.json()) as Refusal;
show("the refusal", {
  code: refusal.code,
  providers: refusal.captcha?.providers.map((each) => each.provider),
});
checkEqual(
  "it names the proof-of-work widget",
  refusal.captcha?.providers[0]?.provider,
  "pow",
);
checkEqual(
  "another account from the same address: no CAPTCHA",
  (await site.signInAs("bob@example.com", PASSWORD)).status,
  200,
);

const token = solvePowChallenge(refusal.captcha.providers[0].data) ?? "";
const solved = await site.signInAs("ada@example.com", PASSWORD, {
  "x-captcha-response": token,
  "x-captcha-provider": "pow",
});
checkEqual("solved, in x-captcha-response: 200", solved.status, 200);
check(
  "and a session cookie",
  solved.headers.getSetCookie().some((line) => line.includes("session_token")),
);
checkEqual(
  "a token is good once",
  (
    await site.signInAs("ada@example.com", PASSWORD, {
      "x-captcha-response": token,
      "x-captcha-provider": "pow",
    })
  ).status,
  403,
);

/* ------------------------------------------------------------------ */
step("better-auth's captcha plugin as well: double-captcha");

// better-auth's plugin sends each token to its provider's verify URL; here
// a local stand-in for Turnstile, which knows its own token and no other.
const verifier = Bun.serve({
  port: 0,
  fetch: async (request) =>
    Response.json({ success: (await request.text()).includes("plugin-token") }),
});
const both = await host([
  captcha({
    provider: "cloudflare-turnstile",
    secretKey: "turnstile-secret-placeholder",
    endpoints: ["/sign-in/email"],
    siteVerifyURLOverride: `http://127.0.0.1:${verifier.port}/siteverify`,
  }),
]);
for (let i = 1; i <= 2; i++) {
  await both.signInAs("ada@example.com", "not the password", {
    "x-captcha-response": "plugin-token",
  });
}
const again = (await (
  await both.signInAs("ada@example.com", PASSWORD, {
    "x-captcha-response": "plugin-token",
  })
).json()) as Refusal;
const second = solvePowChallenge(again.captcha.providers[0].data) ?? "";
const twice = await both.signInAs("ada@example.com", PASSWORD, {
  "x-captcha-response": second,
  "x-captcha-provider": "pow",
});
show("status with both verifying", twice.status);
const warned = both.events.filter(
  (event) => event.fields?.warning === "double-captcha",
);
checkEqual("double-captcha, once", warned.length, 1);
checkEqual(
  "naming the path and the rule",
  [warned[0]?.fields?.path, warned[0]?.fields?.rule],
  ["/api/auth/sign-in/email", "sign-in-captcha"],
);
await verifier.stop(true);

summary();
