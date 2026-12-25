/**
 * The hosted CAPTCHA providers' own options, and `assess()`: what one token
 * came to, with the reason when it failed. A fake `fetch` stands in for
 * every provider, so nothing here reaches Google or Friendly Captcha.
 *
 * ```bash
 * bun 10-challenges/captcha-assess.ts
 * ```
 *
 * - **`assess(token, expect, context)`** answers `{ ok, reason, score,
 *   action, hostname, codes, unavailable, … }`. `reason` sorts a failure:
 *   `score`, `action` and `host` (the token was real, but not for this),
 *   `rejected` (the provider said no), `unavailable` (the provider could
 *   not be asked: fail open or closed is yours to choose) and
 *   `misconfigured` (your keys are wrong: an alert, never the visitor's
 *   fault).
 * - **`recaptcha()`**: `version: 2` takes `size` (`"invisible"` runs on
 *   submit) and no score; `version: 3` a `minScore`. `host:
 *   "www.recaptcha.net"` serves and verifies from there, where google.com
 *   is blocked. `sendClientIp: false` keeps the visitor's address from the
 *   provider.
 * - **`recaptchaEnterprise()`** takes an `apiKey`, or `token`, a function
 *   returning an access token (your service account's), and sends the
 *   address and `User-Agent` in its assessment.
 * - **`friendlyCaptcha()`** takes an `apiKey` and an `endpoint` (`"eu"`
 *   processes in the EU); it has no actions and no `sendClientIp`.
 */
import {
  friendlyCaptcha,
  recaptcha,
  recaptchaEnterprise,
} from "@bunnery/security/challenge";
import type { ChallengeContext } from "@bunnery/security/challenge";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("the hosted CAPTCHA providers, and what a token came to");

/** One verify call as the fake received it. */
interface Call {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}
const calls: Call[] = [];
/** The fake provider's next answer: a body, a status, or a network failure. */
let next: { status?: number; body?: unknown; down?: boolean } = {};

/** A fake verify endpoint: records the call, answers `next`. */
const fakeFetch = (
  url: string,
  init: { body: URLSearchParams | string; headers?: Record<string, string> },
) => {
  calls.push({ url, headers: init.headers ?? {}, body: String(init.body) });
  if (next.down === true) return Promise.reject(new Error("ECONNRESET"));
  return Promise.resolve(
    Response.json(next.body ?? {}, { status: next.status ?? 200 }),
  );
};
/** The last call the fake received. */
const last = () => calls.at(-1)!;

const context: ChallengeContext = {
  client: "198.51.100.7",
  risk: 0,
  hostname: "shop.example",
  userAgent: "Mozilla/5.0 (example)",
};
/** One field of a form-encoded body. */
const field = (body: string, name: string) =>
  new URLSearchParams(body).get(name);

/* ------------------------------------------------------------------ */
step("reCAPTCHA v2, invisible, from www.recaptcha.net");
const v2 = recaptcha({
  version: 2,
  size: "invisible",
  host: "www.recaptcha.net",
  siteKey: "your-v2-site-key",
  secret: "your-v2-secret",
  fetch: fakeFetch,
});
const widget = await v2.issue(context);
show("its scripts", widget.scripts);
checkEqual(
  "loaded from recaptcha.net, run on submit",
  [widget.scripts, widget.script?.includes("grecaptcha.execute()")],
  [
    ["https://www.recaptcha.net/recaptcha/api.js?onload=bunSecurityRecaptcha"],
    true,
  ],
);
next = { body: { success: true, hostname: "shop.example" } };
const passed = await v2.assess("token-1", {}, context);
show("assess", passed);
checkEqual(
  "ok, with no score (v2 has none)",
  [passed.ok, passed.score, passed.reason],
  [true, undefined, undefined],
);
checkEqual(
  "verified at recaptcha.net, with the visitor's address",
  [last().url, field(last().body, "remoteip")],
  ["https://www.recaptcha.net/recaptcha/api/siteverify", "198.51.100.7"],
);

const quiet = recaptcha({
  version: 2,
  siteKey: "your-v2-site-key",
  secret: "your-v2-secret",
  sendClientIp: false,
  fetch: fakeFetch,
});
await quiet.assess("token-2", {}, context);
checkEqual(
  "sendClientIp: false: no remoteip",
  field(last().body, "remoteip"),
  null,
);
await checkRejects(
  "minScore on version 2",
  () =>
    Promise.resolve().then(() =>
      recaptcha({
        version: 2,
        siteKey: "k",
        secret: "s",
        minScore: 0.5,
      } as never),
    ),
  { name: "ConfigError", message: /version 2/ },
);

/* ------------------------------------------------------------------ */
step("reCAPTCHA v3: a score, an action, a host");
const v3 = recaptcha({
  version: 3,
  siteKey: "your-v3-site-key",
  secret: "your-v3-secret",
  action: "login",
  minScore: 0.7,
  fetch: fakeFetch,
});
/** What a v3 answer came to: its `ok` and `reason`. */
const v3With = async (body: Record<string, unknown>, token: string) => {
  next = { body: { success: true, hostname: "shop.example", ...body } };
  const result = await v3.assess(token, {}, context);
  return [result.ok, result.reason];
};
checkEqual(
  "0.9 at login: ok",
  await v3With({ score: 0.9, action: "login" }, "token-3"),
  [true, undefined],
);
checkEqual(
  "0.3: score",
  await v3With({ score: 0.3, action: "login" }, "token-4"),
  [false, "score"],
);
checkEqual(
  "a signup token at login: action",
  await v3With({ score: 0.9, action: "signup" }, "token-5"),
  [false, "action"],
);
checkEqual(
  "solved on another site: host",
  await v3With(
    { score: 0.9, action: "login", hostname: "elsewhere.example" },
    "token-6",
  ),
  [false, "host"],
);
next = { body: { success: false, "error-codes": ["invalid-input-response"] } };
const rejected = await v3.assess("token-7", {}, context);
checkEqual(
  "the provider said no: rejected, with its codes",
  [rejected.reason, rejected.codes],
  ["rejected", ["invalid-input-response"]],
);
next = { body: { success: false, "error-codes": ["invalid-input-secret"] } };
checkEqual(
  "a wrong secret: misconfigured",
  (await v3.assess("token-8", {}, context)).reason,
  "misconfigured",
);
next = { down: true };
const down = await v3.assess("token-9", {}, context);
checkEqual(
  "the provider unreachable: unavailable",
  [down.ok, down.reason, down.unavailable],
  [false, "unavailable", true],
);

/* ------------------------------------------------------------------ */
step("reCAPTCHA Enterprise, with an access token from your own source");
let tokenCalls = 0;
const enterprise = recaptchaEnterprise({
  siteKey: "your-enterprise-site-key",
  project: "example-project",
  // Your service account's access token, fetched however you fetch it.
  token: () => {
    tokenCalls++;
    return Promise.resolve("access-token-not-a-real-secret");
  },
  action: "checkout",
  fetch: fakeFetch,
});
next = {
  body: {
    tokenProperties: {
      valid: true,
      hostname: "shop.example",
      action: "checkout",
    },
    riskAnalysis: { score: 0.8, reasons: [] },
  },
};
const assessed = await enterprise.assess("token-10", {}, context);
const event = (JSON.parse(last().body) as { event: Record<string, string> })
  .event;
show("the assessment it sent", { url: last().url, event });
checkEqual("ok, scored 0.8", [assessed.ok, assessed.score], [true, 0.8]);
checkEqual(
  "the token as a bearer, asked for once",
  [last().headers.authorization, tokenCalls],
  ["Bearer access-token-not-a-real-secret", 1],
);
checkEqual(
  "the event: the site key, the action, the address and User-Agent",
  [event.siteKey, event.expectedAction, event.userIpAddress, event.userAgent],
  [
    "your-enterprise-site-key",
    "checkout",
    "198.51.100.7",
    "Mozilla/5.0 (example)",
  ],
);
await checkRejects(
  "a legacy secret",
  () =>
    Promise.resolve().then(() =>
      recaptchaEnterprise({
        siteKey: "k",
        project: "p",
        secret: "s",
      } as never),
    ),
  { name: "ConfigError", message: /apiKey or by token/ },
);
await checkRejects(
  "both apiKey and token",
  () =>
    Promise.resolve().then(() =>
      recaptchaEnterprise({
        siteKey: "k",
        project: "p",
        apiKey: "a",
        token: () => Promise.resolve("t"),
      }),
    ),
  { name: "ConfigError", message: /exactly one/ },
);

/* ------------------------------------------------------------------ */
step("Friendly Captcha, processed in the EU");
const friendly = friendlyCaptcha({
  siteKey: "your-friendly-site-key",
  apiKey: "your-friendly-api-key",
  endpoint: "eu",
  fetch: fakeFetch,
});
next = {
  body: {
    success: true,
    data: { challenge: { origin: "https://shop.example" } },
  },
};
const friendlyPassed = await friendly.assess("token-11", {}, context);
checkEqual(
  "ok, verified at the EU endpoint",
  [friendlyPassed.ok, new URL(last().url).hostname],
  [true, "eu.frcapi.com"],
);
next = {
  status: 401,
  body: { success: false, error: { error_code: "auth_invalid" } },
};
checkEqual(
  "a wrong API key: misconfigured",
  (await friendly.assess("token-12", {}, context)).reason,
  "misconfigured",
);
await checkRejects(
  "an action",
  () =>
    Promise.resolve().then(() =>
      friendlyCaptcha({
        siteKey: "k",
        apiKey: "a",
        action: "login",
      } as never),
    ),
  { name: "ConfigError", message: /action is not supported/ },
);
await checkRejects(
  "a secret in place of apiKey",
  () =>
    Promise.resolve().then(() =>
      friendlyCaptcha({ siteKey: "k", secret: "s" } as never),
    ),
  { name: "ConfigError", message: /apiKey/ },
);

summary();
