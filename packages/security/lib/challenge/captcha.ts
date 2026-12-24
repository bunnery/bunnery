/**
 * Hosted CAPTCHAs: Cloudflare Turnstile and hCaptcha, each a few lines over
 * `fetch`, no SDK. The widget yields a token; the server posts `secret`,
 * `response` and `remoteip` to the provider's verify endpoint, and checks
 * `success`, the `hostname` and, when set, the action, customer data and
 * score. Server-side verification is mandatory: the client is never trusted
 * alone. A network failure or a timeout fails the answer.
 *
 * Shared by every hosted provider: one bounded read of the answer, the
 * providers' error codes sorted into "the token is bad", "the provider is
 * down" and "our configuration is wrong", a replay cache (local plus the
 * shared store), and test-key detection.
 */
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { ConfigError, createLogger, resolveLogger } from "@bunnery/common";
import type { Logger, LoggerLike } from "@bunnery/common";
import type { SharedStateStore } from "../engine/shared";
import { replayCache } from "./replay";
import type { ReplayCache } from "./replay";
import type {
  CaptchaAnswers,
  CaptchaAssessment,
  CaptchaExpectation,
  CaptchaFailure,
  CaptchaProvider,
  ChallengeVerdict,
} from "./types";

/** The `fetch` the adapters call: the global one, or a test's. */
export type VerifyFetch = (
  input: string,
  init: {
    method: string;
    body: URLSearchParams;
    signal: AbortSignal;
    headers?: Record<string, string>;
  },
) => Promise<Response>;

/** Options for {@link turnstile} and {@link hcaptcha}. */
export interface CaptchaOptions {
  /** The widget's site key (public). */
  readonly siteKey: string;
  /** The verification secret (private). */
  readonly secret: string;
  /**
   * The hostnames a solved token may name. Default: the host the request
   * was made to.
   */
  readonly hostnames?: readonly string[];
  /**
   * The action the widget was rendered with; a token for another is
   * refused. Default: not checked. Turnstile only: hCaptcha's verify answer
   * names no action, so `hcaptcha()` refuses this option with a
   * `ConfigError` (and its type does not take it).
   */
  readonly action?: string;
  /** The `fetch` to verify with. Default the global `fetch`. */
  readonly fetch?: VerifyFetch;
  /** How long a verification may take, in ms, a retry included. Default `5000`. */
  readonly timeoutMs?: number;
  /** The verify endpoint, for a self-hosted or test one. Default the provider's. */
  readonly verifyUrl?: string;
  /**
   * Accepts the provider's published test keys, and the fixed host their
   * answers name, for tests. Outside test mode a test key's answer fails
   * and logs an error once, and a test secret under `NODE_ENV=production`
   * throws a `ConfigError` at construction. Default `false`.
   */
  readonly testMode?: boolean;
  /** Sends the client's address to the provider as `remoteip`. Default `true`; `false` keeps it from the provider. */
  readonly sendClientIp?: boolean;
  /**
   * A shared store (`createSecurity`'s `store`, such as `cacheStore(cache)`
   * from `./stores`): each verified token is also marked there, with one
   * atomic `increment`, so a token is single use across processes. When
   * the store fails or is slower than {@link storeTimeoutMs}, the local
   * cache alone decides. Default: the local cache only.
   */
  readonly store?: Pick<SharedStateStore, "increment">;
  /** How long the shared replay check may take, in ms. Default `100`. */
  readonly storeTimeoutMs?: number;
  /** The most tokens the local replay cache holds. Default `100_000`. */
  readonly maxReplay?: number;
  /** Where the test-key error goes: anything `resolveLogger` accepts. Default a console logger named `bun-security`. */
  readonly logger?: LoggerLike;
  /** The clock, epoch ms, for the replay cache. Default `Date.now`. */
  readonly now?: () => number;
}

/** The most of a verify answer read, in bytes. */
const MAX_ANSWER_BYTES = 65_536;

/** The fields read from a provider's verify answer. */
export interface SiteVerify {
  /** Whether the token is good. */
  readonly success?: unknown;
  /** The hostname the widget was solved on. */
  readonly hostname?: unknown;
  /** The widget's action (Turnstile, reCAPTCHA). */
  readonly action?: unknown;
  /** The widget's customer data (Turnstile). */
  readonly cdata?: unknown;
  /** The score: hCaptcha Enterprise's risk (`0` safe, `1` a bot), reCAPTCHA v3's (`1` a person). */
  readonly score?: unknown;
  /** Turnstile's metadata: `result_with_testing_key` marks a test key's answer. */
  readonly metadata?: unknown;
  /** Why not. */
  readonly "error-codes"?: unknown;
}

/** One hosted CAPTCHA's shape. */
export interface CaptchaKind {
  /** Its id. */
  readonly id: string;
  /** Its name in messages. */
  readonly name: string;
  /** The form field its widget fills. */
  readonly field: string;
  /** Its verify endpoint. */
  readonly verifyUrl: string;
  /** Its script. */
  readonly script: string;
  /** The origins its widget needs. */
  readonly origins: {
    /** `script-src`: where its script loads more script from. */
    readonly script: readonly string[];
    /** `frame-src`: its widget's iframe. */
    readonly frame: readonly string[];
    /** `connect-src`: what its script calls. */
    readonly connect: readonly string[];
    /** `style-src`: its widget's stylesheets. */
    readonly style: readonly string[];
  };
  /** Its widget's markup. */
  readonly html: (siteKey: string, action: string | undefined) => string;
  /** An inline script the challenge page runs (reCAPTCHA v3's execute), or `undefined`. */
  readonly inline?: (siteKey: string, action: string | undefined) => string;
  /** What its answers carry. */
  readonly answers: CaptchaAnswers;
  /** Its published test secrets. */
  readonly testSecrets: readonly string[];
  /** The host its test keys' answers name. */
  readonly testHost: string;
  /** Whether it posts its site key (hCaptcha). */
  readonly postsSiteKey: boolean;
  /** Whether a failed call may be retried once with an `idempotency_key` (Turnstile). */
  readonly retries: boolean;
  /** Its answer's score, normalised to `0` (a bot) … `1` (a person); `undefined` when it has none. */
  readonly score: (answer: SiteVerify) => number | undefined;
  /** Whether every answer must carry a score (reCAPTCHA v3): a scoreless one fails. */
  readonly requiresScore: boolean;
}

/** Error codes meaning our request is wrong, never the token: never failed open. */
const MISCONFIGURED_CODES = new Set([
  "missing-input-secret",
  "invalid-input-secret",
  "invalid-parsed-secret",
  "invalid-widget-id",
  "sitekey-secret-mismatch",
  "invalid-sitekey",
  "missing-sitekey",
  "invalid-keys",
  "bad-request",
]);

/** Error codes meaning the provider could not judge the token now. */
const UNAVAILABLE_CODES = new Set(["internal-error"]);

/** `text` escaped for an HTML attribute. */
export function attribute(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

/** No error codes. */
const NO_CODES: readonly string[] = [];

/** The answer's error codes, as strings. */
function codesOf(answer: SiteVerify): readonly string[] {
  const codes = answer["error-codes"];
  return Array.isArray(codes)
    ? codes.filter((code): code is string => typeof code === "string")
    : NO_CODES;
}

/** Reads at most {@link MAX_ANSWER_BYTES} of a JSON object answer. */
export async function readVerifyAnswer(
  response: Response,
): Promise<Record<string, unknown>> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_ANSWER_BYTES) throw new Error("answer too large");
  if (response.body === null) throw new Error("empty answer");
  const chunks: Uint8Array[] = [];
  let total = 0;
  // Leaving the loop early cancels the rest of the body.
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_ANSWER_BYTES) throw new Error("answer too large");
    chunks.push(chunk);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("answer is not an object");
  }
  return parsed as Record<string, unknown>;
}

/** What one call to the verify endpoint came to. */
type Outcome =
  | { readonly kind: "answer"; readonly answer: SiteVerify }
  | {
      readonly kind: "unavailable" | "misconfigured";
      readonly detail: string;
      readonly codes: readonly string[];
    };

/** The interstitial's expectations: the provider's own options alone. */
const NO_EXPECTATION: CaptchaExpectation = {};

/** A passed verdict. */
const PASSED: ChallengeVerdict = { ok: true };

/** The message of a thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Builds a hosted CAPTCHA provider over a siteverify endpoint. */
export function siteverifyCaptcha(
  kind: CaptchaKind,
  options: CaptchaOptions,
): CaptchaProvider {
  for (const key of ["siteKey", "secret"] as const) {
    if (typeof options[key] !== "string" || options[key].length === 0) {
      throw new ConfigError(`${kind.id}(): ${key} is required`);
    }
  }
  const verifyUrl = options.verifyUrl ?? kind.verifyUrl;
  const timeoutMs = options.timeoutMs ?? 5000;
  const storeTimeoutMs = options.storeTimeoutMs ?? 100;
  const maxReplay = options.maxReplay ?? 100_000;
  for (const [name, value] of [
    ["timeoutMs", timeoutMs],
    ["storeTimeoutMs", storeTimeoutMs],
    ["maxReplay", maxReplay],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new ConfigError(
        `${kind.id}(): ${name} must be a positive whole number; got ${String(value)}`,
      );
    }
  }
  const providerTestMode = options.testMode === true;
  const testSecret = kind.testSecrets.includes(options.secret);
  if (
    testSecret &&
    !providerTestMode &&
    process.env.NODE_ENV === "production"
  ) {
    throw new ConfigError(
      `${kind.id}(): secret is ${kind.name}'s published test secret, which passes every token; use your real secret in production, or set testMode: true`,
    );
  }
  const sendClientIp = options.sendClientIp !== false;
  const post: VerifyFetch =
    options.fetch ?? ((input, init) => fetch(input, init));
  const logger: Logger = resolveLogger(
    options.logger,
    createLogger({ name: "bun-security" }),
  );
  const replay: ReplayCache = replayCache({
    lifetimeMs: kind.answers.tokenLifetimeMs,
    max: maxReplay,
    store: options.store,
    storeTimeoutMs,
    now: options.now ?? Date.now,
    prefix: `captcha:${kind.id}:`,
  });
  let warnedTestKey = false;

  /** One assessment, every field set. */
  const result = (
    reason: CaptchaFailure | undefined,
    detail: string | undefined,
    answer: SiteVerify | undefined,
    codes: readonly string[],
    testKey: boolean,
  ): CaptchaAssessment => ({
    ok: reason === undefined,
    provider: kind.id,
    score: answer === undefined ? undefined : kind.score(answer),
    action:
      answer !== undefined && typeof answer.action === "string"
        ? answer.action
        : undefined,
    hostname:
      answer !== undefined && typeof answer.hostname === "string"
        ? answer.hostname
        : undefined,
    codes,
    reason,
    detail,
    unavailable: reason === "unavailable" || reason === "misconfigured",
    testKey,
  });

  /** Posts `body` once, sorting what comes back. */
  const call = async (
    body: URLSearchParams,
    signal: AbortSignal,
  ): Promise<Outcome> => {
    let response: Response;
    try {
      response = await post(verifyUrl, { method: "POST", body, signal });
    } catch (error) {
      return {
        kind: "unavailable",
        detail: `verification failed: ${messageOf(error)}`,
        codes: NO_CODES,
      };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return {
        kind: response.status >= 500 ? "unavailable" : "misconfigured",
        detail: `verify endpoint answered ${response.status}`,
        codes: NO_CODES,
      };
    }
    let answer: SiteVerify;
    try {
      answer = await readVerifyAnswer(response);
    } catch (error) {
      return {
        kind: "unavailable",
        detail: `verification failed: ${messageOf(error)}`,
        codes: NO_CODES,
      };
    }
    if (answer.success !== true) {
      const codes = codesOf(answer);
      if (codes.some((code) => MISCONFIGURED_CODES.has(code))) {
        return {
          kind: "misconfigured",
          detail: `rejected: ${JSON.stringify(codes)}`,
          codes,
        };
      }
      if (codes.some((code) => UNAVAILABLE_CODES.has(code))) {
        return {
          kind: "unavailable",
          detail: `rejected: ${JSON.stringify(codes)}`,
          codes,
        };
      }
    }
    return { kind: "answer", answer };
  };

  /** Judges a provider's answer against the expectations. */
  const judge = (
    answer: SiteVerify,
    expect: CaptchaExpectation,
    hostnameOfRequest: string,
  ): CaptchaAssessment => {
    const codes = codesOf(answer);
    const marked =
      typeof answer.metadata === "object" &&
      answer.metadata !== null &&
      (answer.metadata as { result_with_testing_key?: unknown })
        .result_with_testing_key === true;
    const testKey = testSecret || marked;
    if (answer.success !== true) {
      return result(
        "rejected",
        `rejected: ${JSON.stringify(codes)}`,
        answer,
        codes,
        testKey,
      );
    }
    const testMode = expect.testMode ?? providerTestMode;
    if (testKey && !testMode) {
      if (!warnedTestKey) {
        warnedTestKey = true;
        logger.error(
          `@bunnery/security: ${kind.id}() refused a token answered by ${kind.name}'s published test key, outside test mode. Set testMode: true in tests; in production, use your real secret.`,
        );
      }
      return result(
        "test-key",
        "answered by a test key outside test mode",
        answer,
        codes,
        true,
      );
    }
    const hostnames = expect.hostnames ??
      options.hostnames ?? [hostnameOfRequest];
    const hostname = answer.hostname;
    if (
      typeof hostname !== "string" ||
      !(hostnames.includes(hostname) || (testKey && hostname === kind.testHost))
    ) {
      return result(
        "host",
        `solved on another host: ${String(hostname)}`,
        answer,
        codes,
        testKey,
      );
    }
    const action = expect.action ?? options.action;
    if (action !== undefined && answer.action !== action) {
      return result(
        "action",
        `for another action: ${String(answer.action)}`,
        answer,
        codes,
        testKey,
      );
    }
    if (expect.cdata !== undefined && answer.cdata !== expect.cdata) {
      return result("cdata", "for other customer data", answer, codes, testKey);
    }
    const score = kind.score(answer);
    if (kind.requiresScore && score === undefined) {
      return result("score", "no score in the answer", answer, codes, testKey);
    }
    if (expect.minScore !== undefined) {
      if (score === undefined || score < expect.minScore) {
        return result(
          "score",
          score === undefined
            ? "no score in the answer"
            : `score ${score} under ${expect.minScore}`,
          answer,
          codes,
          testKey,
        );
      }
    }
    return result(undefined, undefined, answer, codes, testKey);
  };

  const provider: CaptchaProvider = {
    id: kind.id,
    field: kind.field,
    answers: kind.answers,
    issue: () => ({
      provider: kind.id,
      field: kind.field,
      html: kind.html(options.siteKey, options.action),
      scripts: [kind.script],
      ...(kind.inline === undefined
        ? {}
        : { script: kind.inline(options.siteKey, options.action) }),
      origins: kind.origins,
      data: {
        siteKey: options.siteKey,
        field: kind.field,
        ...(options.action ? { action: options.action } : {}),
      },
    }),
    async assess(token, expect, context) {
      if (token.length === 0) {
        return result("missing", "missing token", undefined, NO_CODES, false);
      }
      if (token.length > kind.answers.maxTokenLength) {
        return result(
          "oversized",
          "oversized token",
          undefined,
          NO_CODES,
          false,
        );
      }
      const claim = await replay.claim(token);
      if (claim.replayed) {
        return result("replayed", "replayed token", undefined, NO_CODES, false);
      }
      try {
        const body = new URLSearchParams({
          secret: options.secret,
          response: token,
        });
        if (sendClientIp && context.client) {
          body.set("remoteip", context.client);
        }
        if (kind.postsSiteKey) body.set("sitekey", options.siteKey);
        if (kind.retries) body.set("idempotency_key", randomUUID());
        const signal = AbortSignal.timeout(timeoutMs);
        let outcome = await call(body, signal);
        // One retry, with the same idempotency key (so it is not reuse),
        // inside the same timeout, only when the provider could not judge.
        if (kind.retries && outcome.kind === "unavailable" && !signal.aborted) {
          outcome = await call(body, signal);
        }
        if (outcome.kind !== "answer") {
          claim.release();
          return result(
            outcome.kind,
            outcome.detail,
            undefined,
            outcome.codes,
            testSecret,
          );
        }
        return judge(outcome.answer, expect, context.hostname);
      } finally {
        claim.settle();
      }
    },
    async verify(answer, context): Promise<ChallengeVerdict> {
      const assessment = await provider.assess(answer, NO_EXPECTATION, context);
      return assessment.ok
        ? PASSED
        : { ok: false, reason: assessment.detail ?? "refused" };
    },
  };
  return provider;
}

/**
 * Cloudflare Turnstile. Its tokens are single use and valid for 300 s, at
 * most 2048 characters. A call the provider could not judge (a network
 * error, a 5xx, `internal-error`) is retried once with the same
 * `idempotency_key`, inside the same `timeoutMs`. Its answers name the
 * widget's action and customer data (`cdata`), both checkable.
 */
export function turnstile(options: CaptchaOptions): CaptchaProvider {
  return siteverifyCaptcha(
    {
      id: "turnstile",
      name: "Turnstile",
      field: "cf-turnstile-response",
      verifyUrl: "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      script: "https://challenges.cloudflare.com/turnstile/v0/api.js",
      origins: {
        script: ["https://challenges.cloudflare.com"],
        frame: ["https://challenges.cloudflare.com"],
        connect: ["https://challenges.cloudflare.com"],
        style: [],
      },
      html: (siteKey, action) =>
        `<div class="cf-turnstile" data-sitekey="${attribute(siteKey)}"${action ? ` data-action="${attribute(action)}"` : ""} data-callback="bunSecuritySolved"></div>`,
      answers: {
        score: false,
        action: true,
        cdata: true,
        maxTokenLength: 2048,
        tokenLifetimeMs: 300_000,
      },
      testSecrets: [
        "1x0000000000000000000000000000000AA",
        "2x0000000000000000000000000000000AA",
        "3x0000000000000000000000000000000AA",
      ],
      testHost: "example.com",
      postsSiteKey: false,
      retries: true,
      score: () => undefined,
      requiresScore: false,
    },
    options,
  );
}

/**
 * hCaptcha. Its tokens are single use and valid for 120 s. It takes no
 * `action`: hCaptcha's verify answer names none, so the option is refused
 * with a `ConfigError`. hCaptcha Enterprise answers a risk score (`0`
 * safe, `1` a bot), which the assessment inverts to the common scale, so
 * `minScore: 0.7` passes a risk of `0.3` or less.
 */
export function hcaptcha(
  options: Omit<CaptchaOptions, "action"> & {
    /** Not taken: hCaptcha's verify answer names no action to check. */
    readonly action?: undefined;
  },
): CaptchaProvider {
  // A caller without the types (JavaScript, a cast) still gets the refusal:
  // with `action` set, the shared check would refuse every good token.
  if ((options as CaptchaOptions).action !== undefined) {
    throw new ConfigError(
      "hcaptcha(): action is not supported, because hCaptcha's verify answer names no action and every token would be refused; remove the action option",
    );
  }
  return siteverifyCaptcha(
    {
      id: "hcaptcha",
      name: "hCaptcha",
      field: "h-captcha-response",
      verifyUrl: "https://api.hcaptcha.com/siteverify",
      script: "https://js.hcaptcha.com/1/api.js",
      origins: {
        script: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
        frame: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
        connect: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
        style: ["https://hcaptcha.com", "https://*.hcaptcha.com"],
      },
      html: (siteKey) =>
        `<div class="h-captcha" data-sitekey="${attribute(siteKey)}" data-callback="bunSecuritySolved"></div>`,
      answers: {
        score: true,
        action: false,
        cdata: false,
        maxTokenLength: 4096,
        tokenLifetimeMs: 120_000,
      },
      testSecrets: ["0x0000000000000000000000000000000000000000"],
      testHost: "dummy-key-pass",
      postsSiteKey: true,
      retries: false,
      score: (answer) =>
        typeof answer.score === "number" &&
        answer.score >= 0 &&
        answer.score <= 1
          ? 1 - answer.score
          : undefined,
      requiresScore: false,
    },
    options,
  );
}
