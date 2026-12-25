/**
 * Testing CAPTCHAs without the network: `fakeCaptchaVerifier()` answers as
 * the providers' verify endpoints do, scripted per token, and the providers'
 * published test keys are accepted only in test mode.
 *
 * ```bash
 * bun 17-testing/captcha.ts
 * ```
 *
 * - `fakeCaptchaVerifier({ tokens, fallback, hostname, action, score })`
 *   starts a `Bun.serve` on port 0. Point a provider's `verifyUrl` at
 *   `fake.url("turnstile")` (or `"hcaptcha"`, `"recaptcha"`,
 *   `"recaptcha-enterprise"`, `"friendly-captcha"`). Each script gives one
 *   kind of answer: `"pass"`, `"fail"`, `"duplicate"`, `"expired"`,
 *   `"bad-secret"`, `"internal-error"`, `"500"`, `"hang"`, or `{ score,
 *   hostname, action }`. `fake.script()` changes one, `fake.calls` records
 *   what was posted, and `fake.close()` releases a hanging call.
 * - `provider.assess(token, expect, context)` returns one object for every
 *   outcome; its `reason` sorts a failure into `rejected` (the token is
 *   bad), `unavailable` (the provider is down), `misconfigured` (our own
 *   secret is wrong), and the checks of our own: `host`, `action`, `score`,
 *   `replayed`, `test-key`, …
 * - `TURNSTILE_TEST_KEYS` (and `HCAPTCHA_TEST_KEYS`,
 *   `RECAPTCHA_V2_TEST_KEYS`) hold the published keys. Their answers pass
 *   every token and name a fixed host, so outside `testMode: true` they are
 *   refused (`reason: "test-key"`), and a test secret under
 *   `NODE_ENV=production` is a `ConfigError` at once.
 * - `runCaptchaProviderConformance()` (not run here: it registers a
 *   `bun:test` suite) checks a provider of your own against this fake.
 */
import process from "node:process";
import { ConfigError } from "@bunnery/common";
import { recaptcha, turnstile } from "@bunnery/security/challenge";
import type { CaptchaProvider } from "@bunnery/security/challenge";
import {
  fakeCaptchaVerifier,
  TURNSTILE_TEST_KEYS,
} from "@bunnery/security/testing";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Testing CAPTCHAs: the fake verifier and the published test keys");

const fake = await fakeCaptchaVerifier({
  hostname: "shop.example",
  tokens: {
    good: "pass",
    bad: "fail",
    spent: "duplicate",
    stale: "expired",
    "wrong-secret": "bad-secret",
    "their-error": "internal-error",
    "server-error": "500",
    slow: "hang",
    elsewhere: { hostname: "other.example" },
    [TURNSTILE_TEST_KEYS.token]: {
      hostname: TURNSTILE_TEST_KEYS.hostname,
      testKey: true,
    },
  },
});

/** The request the token arrived with: its client and host. */
const context = { client: "198.51.100.5", risk: 0, hostname: "shop.example" };

const site = turnstile({
  siteKey: "turnstile-site-key",
  secret: "turnstile-secret-placeholder",
  verifyUrl: fake.url("turnstile"),
  timeoutMs: 300,
});

/** `provider`'s verdict on `token`: whether it passed, why not, and whether the provider was down. */
async function verdict(provider: CaptchaProvider, token: string, expect = {}) {
  const assessment = await provider.assess(token, expect, context);
  return [assessment.ok, assessment.reason, assessment.unavailable] as const;
}

step("Each script is one kind of answer, sorted by reason");
for (const [token, expected] of [
  ["good", [true, undefined, false]],
  ["bad", [false, "rejected", false]],
  ["spent", [false, "rejected", false]],
  ["stale", [false, "rejected", false]],
  ["wrong-secret", [false, "misconfigured", true]],
  ["their-error", [false, "unavailable", true]],
  ["server-error", [false, "unavailable", true]],
  ["slow", [false, "unavailable", true]],
  ["elsewhere", [false, "host", false]],
] as const) {
  checkEqual(
    `${token}: ok, reason, unavailable`,
    await verdict(site, token),
    expected,
  );
}

step("fake.calls records what was posted; fake.script() changes a token");
const posted = fake.calls.find((call) => call.body.response === "good");
show("the call for the token good", posted);
checkEqual(
  "it was Turnstile's protocol, with our secret and the client's address",
  [posted?.provider, posted?.body.secret, posted?.body.remoteip],
  ["turnstile", "turnstile-secret-placeholder", "198.51.100.5"],
);
fake.script("server-error", "pass");
checkEqual(
  "server-error, now scripted to pass, passes: a token the provider could not judge is forgotten",
  (await verdict(site, "server-error"))[0],
  true,
);
checkEqual(
  "the same token again is refused by our own replay check",
  (await verdict(site, "server-error"))[1],
  "replayed",
);
fake.script("bad", "pass");
checkEqual(
  "bad, rescripted, is still refused: a judged token is never judged again",
  (await verdict(site, "bad"))[1],
  "replayed",
);

step("A scored answer: reCAPTCHA v3's score and action against the rule's");
const scored = recaptcha({
  version: 3,
  siteKey: "recaptcha-site-key",
  secret: "recaptcha-secret-placeholder",
  verifyUrl: fake.url("recaptcha"),
});
fake.script("person", { score: 0.9, action: "checkout" });
fake.script("bot", { score: 0.1, action: "checkout" });
fake.script("other-form", { score: 0.9, action: "login" });
checkEqual(
  "0.9 for checkout passes minScore 0.5",
  await verdict(scored, "person", { action: "checkout", minScore: 0.5 }),
  [true, undefined, false],
);
checkEqual(
  "0.1 fails it",
  (await verdict(scored, "bot", { action: "checkout", minScore: 0.5 }))[1],
  "score",
);
checkEqual(
  "a token solved for another action fails",
  (await verdict(scored, "other-form", { action: "checkout" }))[1],
  "action",
);

step("The published test keys pass only in test mode");
const testKeys = turnstile({
  ...TURNSTILE_TEST_KEYS.pass,
  verifyUrl: fake.url("turnstile"),
  logger: () => {},
});
checkEqual(
  "without testMode, the test key's answer is refused",
  (await verdict(testKeys, TURNSTILE_TEST_KEYS.token))[1],
  "test-key",
);
const testMode = turnstile({
  ...TURNSTILE_TEST_KEYS.pass,
  testMode: true,
  verifyUrl: fake.url("turnstile"),
});
const accepted = await testMode.assess(TURNSTILE_TEST_KEYS.token, {}, context);
checkEqual(
  "with testMode: true it passes, its host example.com accepted",
  [accepted.ok, accepted.testKey, accepted.hostname],
  [true, true, "example.com"],
);

step("A test secret in production is refused when the provider is made");
const environment = process.env.NODE_ENV;
process.env.NODE_ENV = "production";
let refused: unknown;
try {
  turnstile({ ...TURNSTILE_TEST_KEYS.pass });
} catch (error) {
  refused = error;
}
let allowed = true;
try {
  turnstile({ ...TURNSTILE_TEST_KEYS.pass, testMode: true });
} catch {
  allowed = false;
}
if (environment === undefined) delete process.env.NODE_ENV;
else process.env.NODE_ENV = environment;
check(
  "a ConfigError naming the test secret",
  refused instanceof ConfigError &&
    refused.message ===
      "turnstile(): secret is Turnstile's published test secret, which passes every token; use your real secret in production, or set testMode: true",
);
check("…unless testMode is set", allowed);

await fake.close();
summary();
