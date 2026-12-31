/**
 * Google reCAPTCHA v2 (the checkbox, and the invisible badge) and v3 (a
 * score and an action, no puzzle), over Google's `siteverify`, no SDK. The
 * same core as Turnstile and hCaptcha: one bounded read, the error codes
 * sorted, a replay cache, test-key detection.
 *
 * - **v2** answers `success` and `hostname`; it has no action and no score.
 * - **v3** answers a `score` from `0.0` (a bot) to `1.0` (a person) and the
 *   `action` the page executed: an answer without a score is refused (a v2
 *   token must not satisfy a v3 check), and the score must reach
 *   `minScore`, `0.5` by default (Google's own starting threshold).
 *
 * `host: "www.recaptcha.net"` loads the script and verifies there instead
 * of `www.google.com`, for networks that block Google's domain.
 */
import { ConfigError } from "@bunnery/common";
import { attribute, siteverifyCaptcha } from "./captcha";
import type { CaptchaKind, CaptchaOptions } from "./captcha";
import type { Unchecked } from "../policy/unchecked";
import type { CaptchaProvider } from "./types";

/** The hosts reCAPTCHA is served from. */
export type RecaptchaHost = "www.google.com" | "www.recaptcha.net";

/** What every reCAPTCHA version takes. */
interface RecaptchaCommonOptions extends Omit<CaptchaOptions, "action"> {
  /** Where the script loads and tokens are verified. Default `www.google.com`. */
  readonly host?: RecaptchaHost;
}

/** Options for {@link recaptcha} with `version: 2`. */
export interface RecaptchaV2Options extends RecaptchaCommonOptions {
  /** reCAPTCHA v2: the checkbox, or the invisible badge. */
  readonly version: 2;
  /** The widget's size: `normal` (default) and `compact` show the checkbox; `invisible` runs it on load and shows only the badge. */
  readonly size?: "normal" | "compact" | "invisible";
  /** Not taken: a v2 answer names no action to check. */
  readonly action?: undefined;
  /** Not taken: a v2 answer carries no score. */
  readonly minScore?: undefined;
}

/** Options for {@link recaptcha} with `version: 3`. */
export interface RecaptchaV3Options extends RecaptchaCommonOptions {
  /** reCAPTCHA v3: a score, no puzzle. */
  readonly version: 3;
  /**
   * The action the page executes (`grecaptcha.execute(siteKey, { action })`)
   * and the answer must name: letters, digits, `/` and `_`. Default
   * `"challenge"` on the challenge page; a check's own `action` wins.
   */
  readonly action?: string;
  /** The lowest score that passes, `0` to `1`. Default `0.5`; a check's own `minScore` wins. */
  readonly minScore?: number;
}

/** Options for {@link recaptcha}. */
export type RecaptchaOptions = RecaptchaV2Options | RecaptchaV3Options;

/** The v2 widget's size, as either version's options may be read. */
interface SizeOption {
  /** The widget's size (v2 only). */
  readonly size?: RecaptchaV2Options["size"];
}

/** reCAPTCHA's published test secret (v2): any token passes, on `testkey.google.com`. */
const TEST_SECRETS = ["6LeIxAcTAAAAAGG-vFI1TnRWxMZNFuojJ4WifJWe"];

/** A v3 action Google accepts. */
const ACTION = /^[\w/]{1,100}$/;

/** `value` as a JavaScript literal safe inside an inline `<script>`. */
function scriptLiteral(value: string): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

/** The origins reCAPTCHA's widget needs from `host`. */
function originsOf(host: RecaptchaHost) {
  const base = `https://${host}/recaptcha/`;
  return {
    script: [base, "https://www.gstatic.com/recaptcha/"],
    frame:
      host === "www.google.com"
        ? [base, "https://recaptcha.google.com/recaptcha/"]
        : [base],
    connect: [base],
    style: [],
  };
}

/**
 * Google reCAPTCHA: `version: 2` (the checkbox, or `size: "invisible"`) or
 * `version: 3` (a score from `0` to `1` and an action). Its tokens are
 * single use and valid for 120 s. On the challenge page v3 executes on
 * load, at `action`, and v2 invisible runs at once.
 */
export function recaptcha(options: RecaptchaOptions): CaptchaProvider {
  // A caller without the types (JavaScript) still gets each refusal.
  const loose: Unchecked<"version" | "action" | "minScore"> = options;
  const version = loose.version;
  if (version !== 2 && version !== 3) {
    throw new ConfigError(
      `recaptcha(): version must be 2 or 3; got ${String(version)}`,
    );
  }
  const host = options.host ?? "www.google.com";
  if (host !== "www.google.com" && host !== "www.recaptcha.net") {
    throw new ConfigError(
      `recaptcha(): host must be "www.google.com" or "www.recaptcha.net"; got ${JSON.stringify(host)}`,
    );
  }
  const v3 = options.version === 3;
  if (!v3) {
    if (loose.action !== undefined) {
      throw new ConfigError(
        "recaptcha(): action is not supported by version 2, whose answers name no action; remove it, or use version: 3",
      );
    }
    if (loose.minScore !== undefined) {
      throw new ConfigError(
        "recaptcha(): minScore is not supported by version 2, whose answers carry no score; remove it, or use version: 3",
      );
    }
  }
  // Checked when set; the challenge page executes `"challenge"` without one.
  const action = v3 ? options.action : undefined;
  if (action !== undefined && !ACTION.test(action)) {
    throw new ConfigError(
      `recaptcha(): action must be letters, digits, "/" and "_"; got ${JSON.stringify(action)}`,
    );
  }
  const minScore = v3 ? (options.minScore ?? 0.5) : undefined;
  if (
    minScore !== undefined &&
    (typeof minScore !== "number" || !(minScore >= 0 && minScore <= 1))
  ) {
    throw new ConfigError(
      `recaptcha(): minScore must be a number from 0 to 1; got ${String(minScore)}`,
    );
  }
  const size = v3 ? undefined : (options.size ?? "normal");
  if (
    size !== undefined &&
    size !== "normal" &&
    size !== "compact" &&
    size !== "invisible"
  ) {
    throw new ConfigError(
      `recaptcha(): size must be "normal", "compact" or "invisible"; got ${JSON.stringify(size)}`,
    );
  }
  const api = `https://${host}/recaptcha/api.js`;
  const script = v3
    ? `${api}?render=${encodeURIComponent(options.siteKey)}&onload=bunSecurityRecaptcha`
    : size === "invisible"
      ? `${api}?onload=bunSecurityRecaptcha`
      : api;
  const kind: CaptchaKind = {
    id: "recaptcha",
    name: "reCAPTCHA",
    field: "g-recaptcha-response",
    verifyUrl: `https://${host}/recaptcha/api/siteverify`,
    script,
    origins: originsOf(host),
    data: v3
      ? { version: 3, host }
      : { version: 2, size: size ?? "normal", host },
    html: (siteKey) =>
      v3
        ? `<input type="hidden" name="g-recaptcha-response" value=""><p id="bun-security-status">Checking your browser…</p>`
        : `<div class="g-recaptcha" data-sitekey="${attribute(siteKey)}"${size === "normal" ? "" : ` data-size="${size}"`} data-callback="bunSecuritySolved"></div>`,
    ...(v3
      ? {
          inline: (siteKey: string) =>
            `window.bunSecurityRecaptcha = () => grecaptcha.ready(() => grecaptcha.execute(${scriptLiteral(siteKey)}, { action: ${scriptLiteral(action ?? "challenge")} }).then((token) => { const form = document.getElementById("bun-security-challenge"); form.elements["g-recaptcha-response"].value = token; form.submit(); }));`,
        }
      : size === "invisible"
        ? {
            inline: () =>
              `window.bunSecuritySolved = () => document.getElementById("bun-security-challenge").submit(); window.bunSecurityRecaptcha = () => grecaptcha.execute();`,
          }
        : {}),
    answers: {
      score: v3,
      action: v3,
      cdata: false,
      maxTokenLength: 4096,
      tokenLifetimeMs: 120_000,
    },
    testSecrets: TEST_SECRETS,
    testHost: "testkey.google.com",
    postsSiteKey: false,
    retries: false,
    score: (answer) =>
      v3 &&
      typeof answer.score === "number" &&
      answer.score >= 0 &&
      answer.score <= 1
        ? answer.score
        : undefined,
    ...(minScore === undefined ? {} : { minScore }),
  };
  const {
    host: _host,
    version: _version,
    minScore: _minScore,
    action: _action,
    ...versioned
  } = options;
  const { size: _size, ...rest }: RecaptchaCommonOptions & SizeOption =
    versioned;
  return siteverifyCaptcha(kind, {
    ...rest,
    ...(action === undefined ? {} : { action }),
  });
}
