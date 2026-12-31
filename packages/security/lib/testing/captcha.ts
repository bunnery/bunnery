/**
 * Testing hosted CAPTCHAs without the network: the providers' published
 * test keys, and `fakeCaptchaVerifier()`, a local `Bun.serve` on port 0
 * that speaks each provider's verify protocol (their field names, answers
 * and error codes), scripted per token. Point a provider's `verifyUrl` at
 * `fake.url(<provider>)`.
 *
 * ```ts
 * const fake = await fakeCaptchaVerifier({ tokens: { good: "pass", reused: "duplicate", slow: "hang" } });
 * const provider = turnstile({ ...TURNSTILE_TEST_KEYS.pass, testMode: true, verifyUrl: fake.url("turnstile") });
 * ```
 *
 * It imports no test runner.
 */

import { parseJson } from "@bunnery/contract";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { isJsonObject } from "../policy/unchecked";

/** A site key and its secret. */
export interface CaptchaKeyPair {
  /** The site key (public). */
  readonly siteKey: string;
  /** The secret (private). */
  readonly secret: string;
}

/**
 * Cloudflare Turnstile's published test keys. Every answer names the host
 * `example.com` and carries `metadata.result_with_testing_key`, so a
 * provider accepts them only with `testMode: true`.
 */
export const TURNSTILE_TEST_KEYS: {
  /** A visible widget that always passes, with the secret that always passes. */
  readonly pass: CaptchaKeyPair;
  /** A visible widget that always blocks, with the secret that always fails. */
  readonly fail: CaptchaKeyPair;
  /** An invisible widget that always passes, with the secret that always passes. */
  readonly invisiblePass: CaptchaKeyPair;
  /** A widget that forces an interactive challenge, with the secret that always passes. */
  readonly interactive: CaptchaKeyPair;
  /** The secret that answers every token as already spent (`timeout-or-duplicate`). */
  readonly spentSecret: string;
  /** The dummy token the test widgets produce. */
  readonly token: string;
  /** The host every test answer names. */
  readonly hostname: string;
} = {
  pass: {
    siteKey: "1x00000000000000000000AA",
    secret: "1x0000000000000000000000000000000AA",
  },
  fail: {
    siteKey: "2x00000000000000000000AB",
    secret: "2x0000000000000000000000000000000AA",
  },
  invisiblePass: {
    siteKey: "1x00000000000000000000BB",
    secret: "1x0000000000000000000000000000000AA",
  },
  interactive: {
    siteKey: "3x00000000000000000000FF",
    secret: "1x0000000000000000000000000000000AA",
  },
  spentSecret: "3x0000000000000000000000000000000AA",
  token: "XXXX.DUMMY.TOKEN.XXXX",
  hostname: "example.com",
};

/**
 * hCaptcha's published test keys (the publisher keys and the Enterprise
 * ones). Every answer names the host `dummy-key-pass`; a provider accepts
 * them only with `testMode: true`.
 */
export const HCAPTCHA_TEST_KEYS: {
  /** The publisher test key: any solve passes. */
  readonly pass: CaptchaKeyPair;
  /** The Enterprise test key of a safe user. */
  readonly enterpriseSafe: CaptchaKeyPair;
  /** The Enterprise test key of a bot. */
  readonly enterpriseBot: CaptchaKeyPair;
  /** The token the publisher test widget produces. */
  readonly token: string;
  /** The host every test answer names. */
  readonly hostname: string;
} = {
  pass: {
    siteKey: "10000000-ffff-ffff-ffff-000000000001",
    secret: "0x0000000000000000000000000000000000000000",
  },
  enterpriseSafe: {
    siteKey: "20000000-ffff-ffff-ffff-000000000002",
    secret: "0x0000000000000000000000000000000000000000",
  },
  enterpriseBot: {
    siteKey: "30000000-ffff-ffff-ffff-000000000003",
    secret: "0x0000000000000000000000000000000000000000",
  },
  token: "10000000-aaaa-bbbb-cccc-000000000001",
  hostname: "dummy-key-pass",
};

/**
 * Google's published reCAPTCHA v2 test pair: any token passes, on the host
 * `testkey.google.com`, with no score, so it never satisfies a v3 check.
 * There is no v3 test pair.
 */
export const RECAPTCHA_V2_TEST_KEYS: CaptchaKeyPair & {
  /** The host every test answer names. */
  readonly hostname: string;
} = {
  siteKey: "6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI",
  secret: "6LeIxAcTAAAAAGG-vFI1TnRWxMZNFuojJ4WifJWe",
  hostname: "testkey.google.com",
};

/**
 * The verify protocols the fake speaks: the `siteverify` forms of
 * Turnstile, hCaptcha and reCAPTCHA, reCAPTCHA Enterprise's assessments
 * JSON (`recaptcha-enterprise`) and Friendly Captcha's JSON
 * (`friendly-captcha`).
 */
export type FakeCaptchaProtocol =
  | "turnstile"
  | "hcaptcha"
  | "recaptcha"
  | "recaptcha-enterprise"
  | "friendly-captcha";

/**
 * What the fake answers for one token:
 *
 * - `"pass"`: a success on the fake's `hostname`, with its `action`;
 * - `"fail"`: an invalid token;
 * - `"duplicate"`: a token already used;
 * - `"expired"`: a token too old;
 * - `"bad-secret"`: the secret or API key is wrong (`invalid-input-secret`;
 *   reCAPTCHA Enterprise's `403 PERMISSION_DENIED`, Friendly Captcha's
 *   `401 auth_invalid`), a misconfiguration;
 * - `"internal-error"`: Turnstile's "try again" (`internal-error`; a `503`
 *   for the JSON protocols);
 * - `"500"`: an HTTP 500;
 * - `"hang"`: no answer until the fake closes;
 * - an object: a success with these fields instead of the defaults
 *   (`score` on the common scale, `1` a person; the fake inverts it for
 *   hCaptcha's risk score, and Turnstile ignores it).
 */
export type FakeCaptchaScript =
  | "pass"
  | "fail"
  | "duplicate"
  | "expired"
  | "bad-secret"
  | "internal-error"
  | "500"
  | "hang"
  | {
      /** The score on the common scale (`0` a bot, `1` a person); none by default. */
      readonly score?: number;
      /** The hostname the answer names. Default the fake's `hostname`. */
      readonly hostname?: string;
      /** The action the answer names. Default the fake's `action`. */
      readonly action?: string;
      /** Turnstile's customer data. Default none. */
      readonly cdata?: string;
      /** Marks the answer as a test key's (Turnstile's `metadata.result_with_testing_key`). Default `false`. */
      readonly testKey?: boolean;
    };

/** Options for {@link fakeCaptchaVerifier}. */
export interface FakeCaptchaVerifierOptions {
  /** What each token gets. A token not listed gets {@link fallback}. */
  readonly tokens?: Readonly<Record<string, FakeCaptchaScript>>;
  /** What a token not in {@link tokens} gets. Default `"fail"`. */
  readonly fallback?: FakeCaptchaScript;
  /** The hostname a passing answer names. Default `"localhost"`. */
  readonly hostname?: string;
  /** The action a passing answer names. Default none. */
  readonly action?: string;
  /** The score a passing answer carries, on the common scale (`1` a person). Default none. */
  readonly score?: number;
}

/** One verification the fake received. */
export interface FakeCaptchaCall {
  /** The protocol it was posted to. */
  readonly provider: FakeCaptchaProtocol;
  /** What was posted (a form or a JSON body), as strings. */
  readonly body: Readonly<Record<string, string>>;
}

/** A running fake verifier. */
export interface FakeCaptchaVerifier {
  /** The verify URL to pass as a provider's `verifyUrl`. */
  url: (provider: FakeCaptchaProtocol) => string;
  /** Every verification received, in order. */
  readonly calls: readonly FakeCaptchaCall[];
  /** Changes what `token` gets from now on. */
  script: (token: string, script: FakeCaptchaScript) => void;
  /** Stops the server; a hanging verification then answers `503`. */
  close: () => Promise<void>;
}

/** The error codes each protocol answers, by outcome. */
const CODES: Record<
  FakeCaptchaProtocol,
  Record<"fail" | "duplicate" | "expired" | "bad-secret", string>
> = {
  "recaptcha-enterprise": {
    fail: "MALFORMED",
    duplicate: "DUPE",
    expired: "EXPIRED",
    "bad-secret": "PERMISSION_DENIED",
  },
  "friendly-captcha": {
    fail: "response_invalid",
    duplicate: "response_duplicate",
    expired: "response_timeout",
    "bad-secret": "auth_invalid",
  },
  turnstile: {
    fail: "invalid-input-response",
    duplicate: "timeout-or-duplicate",
    expired: "timeout-or-duplicate",
    "bad-secret": "invalid-input-secret",
  },
  hcaptcha: {
    fail: "invalid-input-response",
    duplicate: "already-seen-response",
    expired: "expired-input-response",
    "bad-secret": "invalid-input-secret",
  },
  recaptcha: {
    fail: "invalid-input-response",
    duplicate: "timeout-or-duplicate",
    expired: "timeout-or-duplicate",
    "bad-secret": "invalid-input-secret",
  },
};

/** Reads a posted form or JSON body as strings (a nested object as its JSON). */
async function bodyOf(request: Request): Promise<Record<string, string>> {
  const text = await request.text();
  if ((request.headers.get("content-type") ?? "").includes("json")) {
    let parsed: JsonValue;
    try {
      parsed = parseJson(text);
    } catch {
      return {};
    }
    const out: Record<string, string> = {};
    if (typeof parsed === "object" && parsed !== null) {
      for (const [key, value] of Object.entries(parsed)) {
        out[key] = typeof value === "string" ? value : JSON.stringify(value);
      }
    }
    return out;
  }
  return Object.fromEntries(new URLSearchParams(text));
}

/** The token a call carries: `response`, or reCAPTCHA Enterprise's `event.token`. */
function tokenOf(
  protocol: FakeCaptchaProtocol,
  body: Readonly<Record<string, string>>,
): string {
  if (protocol !== "recaptcha-enterprise") return body.response ?? "";
  try {
    const event = parseJson(body.event ?? "null");
    const token = isJsonObject(event) ? event.token : undefined;
    return typeof token === "string" ? token : "";
  } catch {
    return "";
  }
}

/** Whether a JSON protocol's call names a credential. */
function authenticated(
  protocol: FakeCaptchaProtocol,
  request: Request,
): boolean {
  const headers = request.headers;
  if (protocol === "friendly-captcha") {
    return (headers.get("x-api-key") ?? "") !== "";
  }
  return (
    (headers.get("x-goog-api-key") ?? "") !== "" ||
    /^Bearer \S/.test(headers.get("authorization") ?? "") ||
    new URL(request.url).searchParams.has("key")
  );
}

/** reCAPTCHA Enterprise's answers. */
function enterpriseAnswer(
  script: Exclude<FakeCaptchaScript, "hang" | "500">,
  body: Readonly<Record<string, string>>,
  options: FakeCaptchaVerifierOptions,
  hostname: string,
): Response {
  const error = (code: number, status: string) =>
    Response.json(
      { error: { code, message: `fake: ${status}`, status } },
      { status: code },
    );
  if (script === "bad-secret") return error(403, "PERMISSION_DENIED");
  if (script === "internal-error") return error(503, "UNAVAILABLE");
  let event: JsonValue;
  try {
    event = parseJson(body.event ?? "{}");
  } catch {
    event = {};
  }
  const name = `projects/000000000000/assessments/${crypto.randomUUID()}`;
  const createTime = new Date().toISOString();
  if (typeof script === "string" && script !== "pass") {
    return Response.json({
      name,
      event,
      tokenProperties: {
        valid: false,
        invalidReason: CODES["recaptcha-enterprise"][script],
        hostname: "",
        action: "",
        createTime: "1970-01-01T00:00:00Z",
      },
      riskAnalysis: { score: 0, reasons: [] },
    });
  }
  const fields = typeof script === "object" ? script : {};
  const score = fields.score ?? options.score ?? 0.9;
  return Response.json({
    name,
    event,
    tokenProperties: {
      valid: true,
      invalidReason: "INVALID_REASON_UNSPECIFIED",
      hostname: fields.hostname ?? hostname,
      action: fields.action ?? options.action ?? "",
      createTime,
    },
    riskAnalysis: {
      score,
      reasons: score < 0.5 ? ["AUTOMATION"] : [],
    },
  });
}

/** Friendly Captcha's answers. */
function friendlyAnswer(
  script: Exclude<FakeCaptchaScript, "hang" | "500">,
  hostname: string,
): Response {
  const error = (status: number, code: string) =>
    Response.json(
      {
        success: false,
        error: { error_code: code, detail: `fake: ${code}` },
      },
      { status },
    );
  if (script === "bad-secret") return error(401, "auth_invalid");
  if (script === "internal-error") return error(503, "internal_error");
  if (typeof script === "string" && script !== "pass") {
    return error(200, CODES["friendly-captcha"][script]);
  }
  const fields = typeof script === "object" ? script : {};
  return Response.json({
    success: true,
    data: {
      event_id: `ev_${crypto.randomUUID()}`,
      challenge: {
        timestamp: new Date().toISOString(),
        origin: `https://${fields.hostname ?? hostname}`,
      },
      risk_intelligence: null,
    },
  });
}

/**
 * Starts a fake verifier on `127.0.0.1`, port 0, speaking Turnstile's,
 * hCaptcha's and reCAPTCHA's `siteverify` protocols at `/turnstile`,
 * `/hcaptcha` and `/recaptcha`, reCAPTCHA Enterprise's assessments at
 * `/recaptcha-enterprise` and Friendly Captcha's `siteverify` at
 * `/friendly-captcha`. The two JSON protocols answer a call without their
 * credential (`X-API-Key`; an API key or a bearer token) as the real ones
 * do: `401`. Close it after the tests.
 */
export function fakeCaptchaVerifier(
  options: FakeCaptchaVerifierOptions = {},
): Promise<FakeCaptchaVerifier> {
  const tokens = new Map<string, FakeCaptchaScript>(
    Object.entries(options.tokens ?? {}),
  );
  const fallback = options.fallback ?? "fail";
  const hostname = options.hostname ?? "localhost";
  const calls: FakeCaptchaCall[] = [];
  const hanging: (() => void)[] = [];
  const isProtocol = (name: string): name is FakeCaptchaProtocol =>
    name === "turnstile" ||
    name === "hcaptcha" ||
    name === "recaptcha" ||
    name === "recaptcha-enterprise" ||
    name === "friendly-captcha";

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const name = new URL(request.url).pathname.slice(1);
      if (request.method !== "POST" || !isProtocol(name)) {
        return new Response("not found", { status: 404 });
      }
      const body = await bodyOf(request);
      calls.push({ provider: name, body });
      const json =
        name === "recaptcha-enterprise" || name === "friendly-captcha";
      if (json && !authenticated(name, request)) {
        return name === "friendly-captcha"
          ? Response.json(
              {
                success: false,
                error: {
                  error_code: "auth_required",
                  detail: "fake: no X-API-Key",
                },
              },
              { status: 401 },
            )
          : Response.json(
              {
                error: {
                  code: 401,
                  message: "fake: no credential",
                  status: "UNAUTHENTICATED",
                },
              },
              { status: 401 },
            );
      }
      const script = tokens.get(tokenOf(name, body)) ?? fallback;
      if (script === "hang") {
        await new Promise<void>((resolve) => hanging.push(resolve));
        return new Response("closed", { status: 503 });
      }
      if (script === "500") return new Response("boom", { status: 500 });
      if (name === "recaptcha-enterprise") {
        return enterpriseAnswer(script, body, options, hostname);
      }
      if (name === "friendly-captcha") return friendlyAnswer(script, hostname);
      const challenge_ts = new Date().toISOString();
      if (script === "internal-error") {
        return Response.json({
          success: false,
          "error-codes": ["internal-error"],
        });
      }
      if (typeof script === "string" && script !== "pass") {
        return Response.json({
          success: false,
          "error-codes": [CODES[name][script]],
        });
      }
      const fields = typeof script === "object" ? script : {};
      const answer: JsonObject = {
        success: true,
        challenge_ts,
        hostname: fields.hostname ?? hostname,
        "error-codes": [],
      };
      const action = fields.action ?? options.action;
      if (action !== undefined && name !== "hcaptcha") answer.action = action;
      const score = fields.score ?? options.score;
      if (score !== undefined) {
        answer.score = name === "hcaptcha" ? 1 - score : score;
      }
      if (name === "turnstile") {
        if (fields.cdata !== undefined) answer.cdata = fields.cdata;
        answer.metadata = fields.testKey
          ? { result_with_testing_key: true }
          : {};
      }
      if (name === "hcaptcha") answer.credit = false;
      return Response.json(answer);
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  return Promise.resolve({
    url: (provider) => `${base}/${provider}`,
    calls,
    script(token, script) {
      tokens.set(token, script);
    },
    async close() {
      for (const wake of hanging.splice(0)) wake();
      await server.stop(true);
    },
  });
}
