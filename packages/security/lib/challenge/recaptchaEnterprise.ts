/**
 * reCAPTCHA Enterprise over its assessments API, no SDK: one JSON post to
 * `recaptchaenterprise.googleapis.com/v1/projects/{project}/assessments`,
 * authenticated by an API key (in the `x-goog-api-key` header, never the
 * URL) or by a bearer token the app supplies (`token: () => Promise<string>`,
 * for an app on Google Cloud with its own access-token source). The answer's
 * `tokenProperties` (valid, the reason when not, the action, the hostname)
 * and `riskAnalysis` (the score, its reasons) map onto the checks every
 * hosted provider shares: host, action, score, a replay cache.
 *
 * A token the assessment calls invalid (malformed, expired, a duplicate,
 * for another site) is `rejected`, its `invalidReason` in the codes; the
 * score's `reasons` join the codes too, for logs. An answer the API refuses
 * (`4xx`: a wrong key, a missing permission, an unknown project) is
 * `misconfigured`, never failed open; a `5xx`, `429` (over quota), a
 * timeout or a network error is `unavailable`.
 */
import { ConfigError } from "@bunnery/common";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { readError } from "@bunnery/contract";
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

/** Options for {@link recaptchaEnterprise}. */
export interface RecaptchaEnterpriseOptions extends Omit<
  CaptchaOptions,
  "secret" | "fetch" | "action" | "testMode"
> {
  /** The reCAPTCHA Enterprise key (public), a score key or a checkbox key. */
  readonly siteKey: string;
  /** The Google Cloud project that owns the key: its id or number, the `{project}` of the assessments URL. */
  readonly project: string;
  /** An API key allowed to call the reCAPTCHA Enterprise API, sent in the `x-goog-api-key` header. Set this or {@link token}. */
  readonly apiKey?: string;
  /**
   * Returns an OAuth access token for the API, sent as
   * `Authorization: Bearer <token>`, for each verification (cache it
   * yourself: it is called on every token). Its time counts against
   * `timeoutMs`; a throw is an `unavailable` answer. Set this or
   * {@link apiKey}.
   */
  readonly token?: () => Promise<string>;
  /**
   * The widget, matching the key's integration type: unset for a score key
   * (executed at `action` on the challenge page), `normal` or `compact` for
   * a checkbox key, `invisible` for an invisible one. Default unset.
   */
  readonly size?: "normal" | "compact" | "invisible";
  /**
   * The action the widget runs at (`grecaptcha.enterprise.execute(siteKey,
   * { action })`, or a checkbox's `data-action`), sent as `expectedAction`
   * and checked against the answer's: letters, digits, `/` and `_`. Default
   * not checked (the challenge page executes `"challenge"`); a check's own
   * `action` wins.
   */
  readonly action?: string;
  /** The lowest score that passes, `0` to `1`. Default `0.5` for a score key, not checked for a checkbox or invisible key; a check's own `minScore` wins. */
  readonly minScore?: number;
  /** The `fetch` to verify with; it is given a JSON body. Default the global `fetch`. */
  readonly fetch?: VerifyFetch<string>;
}

/** The assessments API. */
const API = "https://recaptchaenterprise.googleapis.com/v1/projects/";

/** An action Google accepts. */
const ACTION = /^[\w/]{1,100}$/;

/** A project id or number (`my-project-123`, `123456789012`). */
const PROJECT = /^[\w.:-]{1,100}$/;

/** No codes. */
const NO_CODES: readonly string[] = [];

/** `value` as a JavaScript literal safe inside an inline `<script>`. */
function scriptLiteral(value: string): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

/** `value` as an object, or `undefined`. */
function objectOf(value: JsonValue | undefined): JsonObject | undefined {
  return isJsonObject(value) ? value : undefined;
}

/** The strings in `value`, when it is an array. */
function stringsOf(value: JsonValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** Why `signal` aborted, as an `Error` (its reason, or one naming the abort). */
function abortReason(signal: AbortSignal): Error {
  return readError(signal.reason);
}

/** Waits for `promise`, or rejects when `signal` aborts first. */
function within<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortReason(signal));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Sorts an assessment the API answered. */
function readAssessment(answer: JsonObject): VerifyOutcome {
  const token = objectOf(answer.tokenProperties);
  const risk = objectOf(answer.riskAnalysis);
  if (token === undefined) {
    return {
      kind: "unavailable",
      detail: "verification failed: the assessment has no tokenProperties",
      codes: NO_CODES,
    };
  }
  const valid = token.valid === true;
  const codes = stringsOf(risk?.reasons);
  const invalid = token.invalidReason;
  if (
    !valid &&
    typeof invalid === "string" &&
    invalid !== "INVALID_REASON_UNSPECIFIED"
  ) {
    codes.unshift(invalid);
  } else if (!valid) {
    codes.unshift("INVALID");
  }
  return {
    kind: "answer",
    answer: {
      success: valid,
      hostname: token.hostname,
      action: token.action,
      score: risk?.score,
      "error-codes": codes,
    },
  };
}

/** Sorts an answer the API refused: a `4xx` is our request, a `5xx` or `429` the API. */
function refusedAssessment(
  status: number,
  body: JsonObject | undefined,
): VerifyOutcome {
  const error = objectOf(body?.error);
  const code = error?.status;
  const codes = typeof code === "string" ? [code] : NO_CODES;
  return {
    kind: status >= 500 || status === 429 ? "unavailable" : "misconfigured",
    detail: `verify endpoint answered ${status}${codes.length > 0 ? ` (${codes[0]})` : ""}`,
    codes,
  };
}

/**
 * reCAPTCHA Enterprise, over its assessments API (no Google SDK). Its
 * tokens are single use and valid for 120 s. Authenticated by `apiKey`
 * or by `token`, an access-token source of the app's; a score key's
 * answers carry a score from `0` (a bot) to `1` (a person) and the action
 * the page executed, and the score's reasons are in the assessment's
 * `codes`. On the challenge page a score key executes on load, at
 * `action`; `size` renders a checkbox or an invisible key's widget.
 */
export function recaptchaEnterprise(
  options: RecaptchaEnterpriseOptions,
): CaptchaProvider {
  // A caller without the types (JavaScript) still gets each refusal.
  const loose: Unchecked<"apiKey" | "token" | "project" | "secret"> = options;
  if (loose.secret !== undefined) {
    throw new ConfigError(
      "recaptchaEnterprise(): secret is not taken: the assessments API is authenticated by apiKey or by token. A key's legacy secret works only with recaptcha()",
    );
  }
  const hasKey = loose.apiKey !== undefined;
  const hasToken = loose.token !== undefined;
  if (hasKey === hasToken) {
    throw new ConfigError(
      "recaptchaEnterprise(): set exactly one of apiKey (an API key) and token (a function returning an access token)",
    );
  }
  if (hasKey && (typeof loose.apiKey !== "string" || loose.apiKey === "")) {
    throw new ConfigError(
      "recaptchaEnterprise(): apiKey must be a non-empty string",
    );
  }
  if (hasToken && typeof loose.token !== "function") {
    throw new ConfigError(
      "recaptchaEnterprise(): token must be a function returning a promise of an access token",
    );
  }
  if (typeof loose.project !== "string" || !PROJECT.test(loose.project)) {
    throw new ConfigError(
      `recaptchaEnterprise(): project must be a Google Cloud project id or number; got ${JSON.stringify(loose.project)}`,
    );
  }
  const action = options.action;
  if (action !== undefined && !ACTION.test(action)) {
    throw new ConfigError(
      `recaptchaEnterprise(): action must be letters, digits, "/" and "_"; got ${JSON.stringify(action)}`,
    );
  }
  const size = options.size;
  if (
    size !== undefined &&
    size !== "normal" &&
    size !== "compact" &&
    size !== "invisible"
  ) {
    throw new ConfigError(
      `recaptchaEnterprise(): size must be "normal", "compact" or "invisible"; got ${JSON.stringify(size)}`,
    );
  }
  const scoreKey = size === undefined;
  const minScore = options.minScore ?? (scoreKey ? 0.5 : undefined);
  if (
    minScore !== undefined &&
    (typeof minScore !== "number" || !(minScore >= 0 && minScore <= 1))
  ) {
    throw new ConfigError(
      `recaptchaEnterprise(): minScore must be a number from 0 to 1; got ${String(minScore)}`,
    );
  }
  const url =
    options.verifyUrl ??
    `${API}${encodeURIComponent(options.project)}/assessments`;
  const apiKey = options.apiKey;
  const tokenSource = options.token;
  const sendClientIp = options.sendClientIp !== false;
  const siteKey = options.siteKey;

  const protocol: CaptchaProtocol = {
    async request(token, expect, context, signal) {
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (apiKey !== undefined) {
        headers["x-goog-api-key"] = apiKey;
      } else if (tokenSource !== undefined) {
        const bearer = await within(tokenSource(), signal);
        if (typeof bearer !== "string" || bearer === "") {
          return {
            kind: "misconfigured",
            detail: "the token option returned no access token",
            codes: NO_CODES,
          };
        }
        headers.authorization = `Bearer ${bearer}`;
      }
      const expectedAction = expect.action ?? action;
      const event = {
        token,
        siteKey,
        expectedAction,
        userIpAddress:
          sendClientIp && context.client ? context.client : undefined,
        userAgent: context.userAgent || undefined,
      };
      return { url, body: JSON.stringify({ event }), headers };
    },
    read: readAssessment,
    failure: refusedAssessment,
  };

  const api = "https://www.google.com/recaptcha/enterprise.js";
  const script = scoreKey
    ? `${api}?render=${encodeURIComponent(siteKey)}&onload=bunSecurityRecaptcha`
    : size === "invisible"
      ? `${api}?onload=bunSecurityRecaptcha`
      : api;
  const kind: CaptchaKind = {
    id: "recaptcha-enterprise",
    name: "reCAPTCHA Enterprise",
    caller: "recaptchaEnterprise",
    field: "g-recaptcha-response",
    verifyUrl: url,
    script,
    origins: {
      script: [
        "https://www.google.com/recaptcha/",
        "https://www.gstatic.com/recaptcha/",
      ],
      frame: [
        "https://www.google.com/recaptcha/",
        "https://recaptcha.google.com/recaptcha/",
      ],
      connect: ["https://www.google.com/recaptcha/"],
      style: [],
    },
    html: (key, widgetAction) =>
      scoreKey
        ? `<input type="hidden" name="g-recaptcha-response" value=""><p id="bun-security-status">Checking your browser…</p>`
        : `<div class="g-recaptcha" data-sitekey="${attribute(key)}"${size === "normal" ? "" : ` data-size="${size}"`}${widgetAction ? ` data-action="${attribute(widgetAction)}"` : ""} data-callback="bunSecuritySolved"></div>`,
    ...(scoreKey
      ? {
          inline: (key: string, widgetAction: string | undefined) =>
            `window.bunSecurityRecaptcha = () => grecaptcha.enterprise.ready(() => grecaptcha.enterprise.execute(${scriptLiteral(key)}, { action: ${scriptLiteral(widgetAction ?? "challenge")} }).then((token) => { const form = document.getElementById("bun-security-challenge"); form.elements["g-recaptcha-response"].value = token; form.submit(); }));`,
        }
      : size === "invisible"
        ? {
            inline: () =>
              `window.bunSecuritySolved = () => document.getElementById("bun-security-challenge").submit(); window.bunSecurityRecaptcha = () => grecaptcha.enterprise.execute();`,
          }
        : {}),
    answers: {
      score: true,
      action: true,
      cdata: false,
      maxTokenLength: 8192,
      tokenLifetimeMs: 120_000,
    },
    testSecrets: [],
    testHost: "",
    postsSiteKey: false,
    retries: false,
    score: (answer) =>
      typeof answer.score === "number" && answer.score >= 0 && answer.score <= 1
        ? answer.score
        : undefined,
    ...(minScore === undefined ? {} : { minScore }),
    protocol,
  };
  // The shared core reads only the options it knows; the rest stay here.
  return siteverifyCaptcha(kind, options);
}
