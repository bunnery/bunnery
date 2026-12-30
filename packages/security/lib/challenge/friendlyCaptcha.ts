/**
 * Friendly Captcha v2 over its `siteverify` API, no SDK: one JSON post of
 * `response` and `sitekey`, authenticated by the `X-API-Key` header, to the
 * global endpoint or the EU one (`endpoint: "eu"`, processed in the EU).
 * The answer's `success` and `data.challenge.origin` (the host check) map
 * onto the checks every hosted provider shares; its answers carry no score
 * and no action.
 *
 * Its error codes are sorted the way the other providers' are:
 * `auth_required`, `auth_invalid`, `sitekey_invalid`, `response_missing`
 * and `bad_request` mean our request is wrong (`misconfigured`, never
 * failed open); `response_invalid`, `response_timeout` and
 * `response_duplicate` are a refused token (`rejected`). A `5xx`, `429`, a
 * timeout or a network error is `unavailable`. Friendly Captcha publishes
 * no test keys: test with `fakeCaptchaVerifier()`.
 */
import { ConfigError } from "@bunnery/common";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { isJsonObject } from "../policy/unchecked";
import type { Unchecked } from "../policy/unchecked";
import { attribute, siteverifyCaptcha } from "./captcha";
import type {
  CaptchaKind,
  CaptchaOptions,
  CaptchaProtocol,
  VerifyFetch,
  VerifyOutcome,
} from "./captcha";
import type { CaptchaProvider } from "./types";

/** Options for {@link friendlyCaptcha}. */
export interface FriendlyCaptchaOptions extends Omit<
  CaptchaOptions,
  "secret" | "fetch" | "action" | "testMode" | "sendClientIp"
> {
  /** The widget's sitekey (public), also sent with each verification so a token from another sitekey fails. */
  readonly siteKey: string;
  /** The API key (private), sent in the `X-API-Key` header. */
  readonly apiKey: string;
  /**
   * Where puzzles are served and tokens verified: `"global"`
   * (`global.frcapi.com`, the default) or `"eu"` (`eu.frcapi.com`, processed
   * in the EU, on the plans that include it). The widget is pointed there too.
   */
  readonly endpoint?: "global" | "eu";
  /** The `fetch` to verify with; it is given a JSON body. Default the global `fetch`. */
  readonly fetch?: VerifyFetch<string>;
  /** Not taken: Friendly Captcha's answer names no action to check. */
  readonly action?: undefined;
}

/** The error codes that mean our request is wrong, never the token. */
const MISCONFIGURED = new Set([
  "auth_required",
  "auth_invalid",
  "sitekey_invalid",
  "response_missing",
  "bad_request",
]);

/** The SDK the challenge page loads (an exact version, as Friendly Captcha advises). */
const SDK =
  "https://cdn.jsdelivr.net/npm/@friendlycaptcha/sdk@1.1.5/site.compat.min.js";

/** The longest response Friendly Captcha takes, in bytes. */
const MAX_RESPONSE_BYTES = 16_384;

/** No codes. */
const NO_CODES: readonly string[] = [];

/** `value` as an object, or `undefined`. */
function objectOf(value: JsonValue | undefined): JsonObject | undefined {
  return isJsonObject(value) ? value : undefined;
}

/** The answer's error code, as a list. */
function codesOf(body: JsonObject | undefined): readonly string[] {
  const code = objectOf(body?.error)?.error_code;
  return typeof code === "string" ? [code] : NO_CODES;
}

/** The host of a challenge's `origin` (`https://example.com:8443` → `example.com`), or `undefined`. */
function hostOf(origin: JsonValue | undefined): string | undefined {
  if (typeof origin !== "string" || origin === "") return undefined;
  try {
    return new URL(origin).hostname;
  } catch {
    return undefined;
  }
}

/** Sorts a `200` answer. */
function readAnswer(answer: JsonObject): VerifyOutcome {
  const codes = codesOf(answer);
  if (answer.success !== true) {
    if (codes.some((code) => MISCONFIGURED.has(code))) {
      return {
        kind: "misconfigured",
        detail: `rejected: ${JSON.stringify(codes)}`,
        codes,
      };
    }
    return {
      kind: "answer",
      answer: { success: false, "error-codes": [...codes] },
    };
  }
  const challenge = objectOf(objectOf(answer.data)?.challenge);
  return {
    kind: "answer",
    answer: {
      success: true,
      hostname: hostOf(challenge?.origin),
      "error-codes": [...codes],
    },
  };
}

/** Sorts an error status: a `4xx` is our request, a `5xx` or `429` Friendly Captcha's. */
function refusedAnswer(
  status: number,
  body: JsonObject | undefined,
): VerifyOutcome {
  const codes = codesOf(body);
  return {
    kind: status >= 500 || status === 429 ? "unavailable" : "misconfigured",
    detail: `verify endpoint answered ${status}${codes.length > 0 ? ` (${codes[0]})` : ""}`,
    codes,
  };
}

/**
 * Friendly Captcha v2: a proof of work the visitor's browser solves, no
 * puzzle to click, verified over its `siteverify` with an API key. Its
 * tokens are single use, at most 16 KB. `endpoint: "eu"` serves puzzles
 * and verifies in the EU. Its answers carry no score and no action, so
 * `action` is refused with a `ConfigError`.
 */
export function friendlyCaptcha(
  options: FriendlyCaptchaOptions,
): CaptchaProvider {
  // A caller without the types (JavaScript) still gets each refusal.
  const loose: Unchecked<"action" | "apiKey" | "secret" | "endpoint"> = options;
  if (loose.action !== undefined) {
    throw new ConfigError(
      "friendlyCaptcha(): action is not supported, because Friendly Captcha's answer names no action and every token would be refused; remove the action option",
    );
  }
  if (loose.secret !== undefined) {
    throw new ConfigError(
      "friendlyCaptcha(): secret is not taken: pass the API key as apiKey",
    );
  }
  if (typeof loose.apiKey !== "string" || loose.apiKey === "") {
    throw new ConfigError("friendlyCaptcha(): apiKey is required");
  }
  const endpoint = loose.endpoint ?? "global";
  if (endpoint !== "global" && endpoint !== "eu") {
    throw new ConfigError(
      `friendlyCaptcha(): endpoint must be "global" or "eu"; got ${JSON.stringify(endpoint)}`,
    );
  }
  const url =
    options.verifyUrl ??
    `https://${endpoint}.frcapi.com/api/v2/captcha/siteverify`;
  // One object for every call: the fetch only reads it.
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-api-key": options.apiKey,
  };
  const siteKey = options.siteKey;

  const protocol: CaptchaProtocol = {
    request: (token) => ({
      url,
      body: JSON.stringify({ response: token, sitekey: siteKey }),
      headers,
    }),
    read: readAnswer,
    failure: refusedAnswer,
  };

  const kind: CaptchaKind = {
    id: "friendly-captcha",
    name: "Friendly Captcha",
    caller: "friendlyCaptcha",
    field: "frc-captcha-response",
    verifyUrl: url,
    script: SDK,
    origins: {
      script: [],
      frame: ["https://*.frcapi.com"],
      connect: ["https://*.frcapi.com"],
      style: [],
    },
    html: (key) =>
      `<div class="frc-captcha" data-sitekey="${attribute(key)}" data-start="auto"${endpoint === "eu" ? ' data-api-endpoint="eu"' : ""}></div>`,
    inline: () =>
      `document.querySelector(".frc-captcha").addEventListener("frc:widget.complete", () => document.getElementById("bun-security-challenge").submit());`,
    answers: {
      score: false,
      action: false,
      cdata: false,
      maxTokenLength: MAX_RESPONSE_BYTES,
      // Friendly Captcha gives no lifetime; remembered for 30 minutes.
      tokenLifetimeMs: 1_800_000,
    },
    testSecrets: [],
    testHost: "",
    postsSiteKey: true,
    retries: false,
    score: () => undefined,
    maxTokenBytes: MAX_RESPONSE_BYTES,
    protocol,
  };
  // The shared core reads only the options it knows; the rest stay here.
  return siteverifyCaptcha(kind, options);
}
