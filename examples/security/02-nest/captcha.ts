/**
 * CAPTCHAs on a Nest app's forms: `captcha: captchaProviders(…)` in
 * `SecurityModule.forRoot()`, and `@RequireCaptcha()` on a route, in its
 * three forms. Each step is asserted.
 *
 * ```bash
 * bun 02-nest/captcha.ts
 * ```
 *
 * - **`@RequireCaptcha()`** asks for the first provider registered;
 *   `@RequireCaptcha("signup")` for the policy's rule of that id;
 *   `@RequireCaptcha({ provider, action, minScore })` for one provider and
 *   what its answer must say.
 * - **A refusal** is a problem with its `captcha` member, the providers to
 *   show: `403 captcha_required` without a token, `403 captcha_failed`
 *   with a bad or reused one, `503 captcha_unavailable` when the provider
 *   does not answer.
 * - **The token** is read from `x-captcha-response`, then from the parsed
 *   body: the provider's form field, or a JSON `captchaToken`.
 * - **The guard sends the refusal itself** and throws a
 *   `SecurityCaptchaException` with `sent: true`, so the app's own filter
 *   must leave the response alone.
 * - A malformed argument is a `TypeError` when the class is defined; a
 *   provider that is not registered a `ConfigError` on the first request.
 * - The scoring provider is a stand-in (`helpers/scored-captcha.ts`): a
 *   token reads `score=0.9;action=login`.
 */
import type { PowChallengeData } from "@bunnery/security/challenge";
import { BunHttpAdapter } from "@bunnery/nest";
import { RequireCaptcha } from "@bunnery/nest/security";
import { solvePowChallenge } from "@bunnery/security/challenge";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { SCORED } from "./helpers/scored-captcha";
import { CaptchaLogService } from "./modules/captcha-log.service";
import { CaptchaModule } from "./modules/captcha.module";
import "reflect-metadata";

title("CAPTCHAs on a Nest app's forms");

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(CaptchaModule, adapter, { logger: false });
await app.init();
const log = app.get(CaptchaLogService);

/** A CAPTCHA problem, as a client reads it. */
interface CaptchaProblem {
  /** `captcha_required`, `captcha_failed` or `captcha_unavailable`; none on an answer that is no refusal. */
  code?: string;
  /** The providers to show, the challenge data with each. */
  captcha?: { providers: { provider: string; data: unknown }[] };
}

/** `POST path` from one client, with `headers` and a body. */
async function post(
  path: string,
  init: { headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; body: CaptchaProblem & Record<string, unknown> }> {
  const response = await adapter.fetch(path, {
    method: "POST",
    remoteAddress: "198.51.100.20",
    headers: { "content-type": "application/json", ...init.headers },
    body: init.body ?? "{}",
  });
  return {
    status: response.status,
    body: (await response.json()) as CaptchaProblem & Record<string, unknown>,
  };
}

/** The proof of work a refusal asks for, solved as the page's widget would. */
function solve(problem: CaptchaProblem): string {
  const data = problem.captcha?.providers[0]?.data as PowChallengeData;
  return solvePowChallenge(data) ?? "";
}

try {
  /* ---------------------------------------------------------------- */
  step("@RequireCaptcha(): the first provider registered");

  const asked = await post("/contact");
  checkEqual(
    "no token: 403 captcha_required",
    [asked.status, asked.body.code],
    [403, "captcha_required"],
  );
  checkEqual(
    "naming the proof of work, with its challenge",
    asked.body.captcha?.providers.map((each) => each.provider),
    ["pow"],
  );
  const token = solve(asked.body);
  const sent = await post("/contact", {
    headers: { "x-captcha-response": token },
  });
  checkEqual("solved, in x-captcha-response: the route runs", sent, {
    status: 201,
    body: { sent: true },
  });
  const reused = await post("/contact", {
    headers: { "x-captcha-response": token },
  });
  checkEqual(
    "the same token again: 403 captcha_failed",
    [reused.status, reused.body.code],
    [403, "captcha_failed"],
  );
  const inJson = await post("/contact", {
    body: JSON.stringify({
      captchaToken: solve((await post("/contact")).body),
    }),
  });
  checkEqual("a JSON captchaToken in the body", inJson.status, 201);
  const form = await adapter.fetch("/contact", {
    method: "POST",
    remoteAddress: "198.51.100.20",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      altcha: solve((await post("/contact")).body),
    }).toString(),
  });
  checkEqual("the provider's form field (altcha)", form.status, 201);

  /* ---------------------------------------------------------------- */
  step('@RequireCaptcha("signup"): the policy\'s rule');

  const signup = await post("/signup");
  checkEqual(
    "asks for the rule's provider",
    [
      signup.status,
      signup.body.captcha?.providers.map((each) => each.provider),
    ],
    [403, ["signupPow"]],
  );
  const created = await post("/signup", {
    headers: {
      "x-captcha-response": solve(signup.body),
      "x-captcha-provider": "signupPow",
    },
  });
  checkEqual("solved: the route runs", created.body, { created: true });

  /* ---------------------------------------------------------------- */
  step("@RequireCaptcha({ provider, action, minScore })");

  const withScore = (token: string) =>
    post("/login", { headers: { "x-captcha-response": token } });
  checkEqual(
    "a person's score for the right action",
    (await withScore("score=0.9;action=login")).body,
    { signedIn: true },
  );
  const low = await withScore("score=0.2;action=login");
  checkEqual(
    "below minScore: 403 captcha_failed",
    [low.status, low.body.code],
    [403, "captcha_failed"],
  );
  const other = await withScore("score=0.9;action=signup");
  checkEqual(
    "another action: 403 captcha_failed",
    [other.status, other.body.code],
    [403, "captcha_failed"],
  );
  SCORED.setDown(true);
  const down = await withScore("score=0.9;action=login");
  SCORED.setDown(false);
  checkEqual(
    "the provider down: 503 captcha_unavailable",
    [down.status, down.body.code],
    [503, "captcha_unavailable"],
  );

  /* ---------------------------------------------------------------- */
  step("The app's own filter, and the control");

  const refusals = log.caught.filter(
    (each) => each.name === "SecurityCaptchaException",
  );
  check(
    "it saw each refusal as a SecurityCaptchaException, sent: true",
    refusals.length >= 4 && refusals.every((each) => each.sent === true),
    log.caught,
  );
  check(
    "with the check's outcome",
    refusals.every((each) => typeof each.outcome === "string"),
    refusals,
  );
  checkEqual(
    "and the client still read the problem's code, not the filter's answer",
    low.body.code,
    "captcha_failed",
  );
  checkEqual("a route without @RequireCaptcha()", (await post("/open")).body, {
    ok: true,
  });

  /* ---------------------------------------------------------------- */
  step("Refused: a provider not registered, a malformed argument");

  const misnamed = await post("/misnamed");
  checkEqual(
    "a ConfigError on the route's first request",
    [misnamed.status, misnamed.body.error],
    [500, "ConfigError"],
  );
  check(
    "naming the provider",
    String(misnamed.body.message).includes("nowhere"),
    misnamed.body.message,
  );
} finally {
  await app.close();
}

let refusal = "";
try {
  RequireCaptcha(42 as unknown as string);
} catch (error) {
  refusal =
    error instanceof TypeError ? `TypeError: ${error.message}` : String(error);
}
check(
  "@RequireCaptcha(42): a TypeError when the class is defined",
  refusal.startsWith("TypeError"),
  refusal,
);

summary();
