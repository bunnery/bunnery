/**
 * better-auth's sign-ins under @bunnery/security on a Nest app: with
 * `SecurityModule` and `AuthModule` in one app, better-auth's routes get the
 * route stage that `SecurityGuard` cannot give them (they are answered before
 * Nest's guards run). Each step is asserted.
 *
 * ```bash
 * bun 03-nest/defended-sign-in.ts
 * ```
 *
 * - Nothing to set: `AuthModule` finds the app's `SecurityModule`, in either
 *   import order. `authSignInProfiles(auth)` marks the sign-in routes
 *   (`adapter.use(signIn.router)`) and reads the attempted account for
 *   `identify`.
 * - The limit counts per attempted account, refused sign-ins included: the
 *   sixth sign-in of the day for one is `429`, while another account still
 *   signs in.
 * - After two wrong passwords for one account its sign-ins need a CAPTCHA:
 *   `403 captcha_required`, then the token in `x-captcha-response`.
 * - With `encrypted: true` the route stage runs after the decryption, so
 *   `identify` reads the account from the decrypted body.
 */
import type { PowChallengeData } from "@bunnery/security/challenge";
import { authSignInProfiles } from "@bunnery/auth/security";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunHttpAdapter } from "@bunnery/nest";
import { solvePowChallenge } from "@bunnery/security/challenge";
import { NestFactory } from "@nestjs/core";
import { ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { DefendedModule } from "./modules/defended/defended.module";
import { defendedAuth } from "./modules/defended/defended.service";
import "reflect-metadata";

title("better-auth's sign-ins under SecurityModule, on Nest");

/** What a CAPTCHA refusal holds. */
interface Refusal {
  code: string;
  captcha?: { providers: { provider: string; data: PowChallengeData }[] };
}

const keys = generateEncryptionKeys({ id: "sign-in" });

/** The app, booted; `encrypt` sends every sign-in encrypted. */
async function boot(authFirst: boolean, encrypt = false) {
  const auth = defendedAuth();
  const signIn = authSignInProfiles(auth);
  const adapter = new BunHttpAdapter(0);
  adapter.use(signIn.router);
  const app = await NestFactory.create(
    DefendedModule.forRoot({
      auth,
      signIn,
      authFirst,
      keys: encrypt ? keys.privateKey : undefined,
    }),
    adapter,
    { logger: false, abortOnError: false },
  );
  await app.init();
  for (const [email, name] of [
    ["ada@example.com", "Ada"],
    ["bob@example.com", "Bob"],
    ["cy@example.com", "Cy"],
  ] as const) {
    await auth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
  }
  /** Sends a request; `encrypted` says whether its answer came encrypted. */
  const send: (
    input: string,
    init: RequestInit,
  ) => Promise<Response & { encrypted?: boolean }> = encrypt
    ? encryptedFetch(createEncryptor({ publicKeys: keys.publicKey }), {
        fetch: async (request) => await adapter.fetch(request),
      })
    : async (input: string, init: RequestInit) =>
        await adapter.fetch(input, init);
  /** A sign-in for `email`, with `headers` and extra body fields. */
  const signInAs = async (
    email: string,
    password: string,
    headers: Record<string, string> = {},
    extra: Record<string, string> = {},
  ) =>
    await send(`${ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify({ email, password, ...extra }),
    });
  return { app, signInAs };
}

for (const authFirst of [false, true]) {
  /* ---------------------------------------------------------------- */
  step(`AuthModule imported ${authFirst ? "before" : "after"} SecurityModule`);

  const site = await boot(authFirst);
  try {
    const wrong = [];
    for (let i = 0; i < 2; i++)
      wrong.push(
        (await site.signInAs("ada@example.com", "not the password")).status,
      );
    checkEqual(
      "two wrong passwords reach better-auth: 401, 401",
      wrong,
      [401, 401],
    );

    const asked = await site.signInAs("ada@example.com", PASSWORD);
    const refusal = (await asked.json()) as Refusal;
    checkEqual(
      "then the account needs a CAPTCHA: 403 captcha_required",
      [asked.status, refusal.code],
      [403, "captcha_required"],
    );
    checkEqual(
      "another account: no CAPTCHA",
      (await site.signInAs("bob@example.com", PASSWORD)).status,
      200,
    );
    const solved = await site.signInAs("ada@example.com", PASSWORD, {
      "x-captcha-response":
        solvePowChallenge(refusal.captcha!.providers[0].data) ?? "",
      "x-captcha-provider": "pow",
    });
    checkEqual("solved, in x-captcha-response: 200", solved.status, 200);
    check(
      "with the session cookie",
      solved.headers
        .getSetCookie()
        .some((line) => line.includes("session_token")),
    );

    const day = [];
    for (let i = 0; i < 6; i++)
      day.push((await site.signInAs("cy@example.com", PASSWORD)).status);
    checkEqual(
      "five sign-ins a day per account, the sixth 429",
      day,
      [200, 200, 200, 200, 200, 429],
    );
    checkEqual(
      "another account still signs in",
      (await site.signInAs("bob@example.com", PASSWORD)).status,
      200,
    );
  } finally {
    await site.app.close();
  }
}

/* ------------------------------------------------------------------ */
step("encrypted: true: identify reads the decrypted body");

const sealed = await boot(false, true);
try {
  const statuses = [];
  for (let i = 0; i < 2; i++)
    statuses.push(
      (await sealed.signInAs("ada@example.com", "not the password")).status,
    );
  const asked = await sealed.signInAs("ada@example.com", PASSWORD);
  statuses.push(asked.status);
  checkEqual(
    "encrypted sign-ins counted per account: 401, 401, then 403",
    statuses,
    [401, 401, 403],
  );
  checkEqual(
    "the refusal comes back encrypted, with its code",
    [asked.encrypted, ((await asked.json()) as Refusal).code],
    [true, "captcha_required"],
  );
  checkEqual(
    "another account, encrypted: 200",
    (await sealed.signInAs("bob@example.com", PASSWORD)).status,
    200,
  );
} finally {
  await sealed.app.close();
}

summary();
