/**
 * The inline CAPTCHA gate: the policy's `captcha` rules compiled against the
 * providers `captchaProviders()` registered, and the check an integration
 * runs on an admitted request before its handler. The request carries the
 * token itself (a header, the provider's form field or a JSON field); the
 * gate verifies it with the provider and answers whether the request goes
 * on, or the problem it is refused with.
 *
 * Compiled once per policy: the rules' conditions, the providers, the
 * expectations and the token sources. A request the rules do not cover
 * costs the conditions' tests and nothing else.
 */
import { ConfigError, serializeCookie, toDurationMs } from "@bunnery/common";
import type { Logger } from "@bunnery/common";
import {
  clearanceRefusal,
  clearanceToken,
  mintClearance,
} from "../challenge/clearance";
import type {
  CaptchaExpectation,
  CaptchaFailure,
  CaptchaProvider,
  ChallengeContext,
  ChallengeDescriptor,
} from "../challenge/types";
import type { RequestFacts } from "../engine/facts";
import type { CompiledPolicy } from "../policy/compile";
import { compileRuleCondition, RuleInput } from "../rules/compile";
import type { CaptchaProviders } from "./providers";
import type { CaptchaPolicy, CaptchaRulePolicy } from "./types";

/** The header a token is read from by default. */
export const DEFAULT_CAPTCHA_HEADER = "x-captcha-response";

/** The JSON field a token is read from by default. */
export const DEFAULT_CAPTCHA_JSON_FIELD = "captchaToken";

/** The event a verified token signals. */
export const CAPTCHA_PASSED_EVENT = "captcha.passed";
/** The event a refused token signals. */
export const CAPTCHA_FAILED_EVENT = "captcha.failed";
/** The event a provider that could not answer signals. */
export const CAPTCHA_UNAVAILABLE_EVENT = "captcha.unavailable";

/**
 * What the gate made of a request:
 *
 * - `none`: no rule covers it;
 * - `passed`: its token was verified;
 * - `remembered`: it carries a remembered pass for the rule;
 * - `required`: it carries no token;
 * - `failed`: its token was refused;
 * - `unavailable`: the provider could not answer, or refused our own request.
 */
export type CaptchaOutcome =
  "none" | "passed" | "remembered" | "required" | "failed" | "unavailable";

/** The problem codes a refusal answers with. */
export type CaptchaProblemCode =
  "captcha_required" | "captcha_failed" | "captcha_unavailable";

/** One provider a refused client may solve, in a refusal's problem. */
export interface CaptchaProblemProvider {
  /** The provider's name in `captchaProviders()`. */
  readonly provider: string;
  /** The form field its token is posted in. */
  readonly field: string;
  /** The action the token must be made for, when the rule names one. */
  readonly action?: string;
  /** What the client needs to render or solve it: a site key, or the proof of work's challenge; `null` when it could not be issued. */
  readonly data: unknown;
}

/** The `application/problem+json` body of a CAPTCHA refusal. */
export interface CaptchaProblem {
  /** Always `about:blank`. */
  readonly type: "about:blank";
  /** `Forbidden`, or `Service Unavailable`. */
  readonly title: string;
  /** `403`, or `503` for `captcha_unavailable`. */
  readonly status: number;
  /** What happened. */
  readonly code: CaptchaProblemCode;
  /** What to solve, and where to send the token. */
  readonly captcha: {
    /** The providers, in order: render the first the client can. */
    readonly providers: readonly CaptchaProblemProvider[];
    /** The header to send the token in, when the policy reads one. */
    readonly header?: string;
  };
}

/** What {@link CaptchaGate.check} answers. One shape for every outcome. */
export interface CaptchaCheck {
  /** What the gate made of the request. */
  readonly outcome: CaptchaOutcome;
  /** The rule that covered it. */
  readonly rule: string | undefined;
  /** The rule's provider, by its name in `captchaProviders()`. */
  readonly provider: string | undefined;
  /** Whether the rule is in dry run (the request goes on whatever the outcome). */
  readonly dryRun: boolean;
  /** Why the token failed, for logs (never sent to the client). */
  readonly reason: CaptchaFailure | undefined;
  /** The answer's score, when it carried one. */
  readonly score: number | undefined;
  /** The refusal's problem, when the request is refused; `undefined` when it goes on. */
  readonly problem: CaptchaProblem | undefined;
  /** A `Set-Cookie` value to add to the handler's answer (a remembered pass). */
  readonly cookie: string | undefined;
}

/** How an integration reads a request's token. */
export interface CaptchaTokenReader {
  /** A request header, by lower-case name. */
  readonly header: (name: string) => string | null | undefined;
  /** A field of the parsed body (a form's or a JSON object's); `undefined` when there is none. */
  readonly field: (name: string) => unknown;
}

/** A rule, compiled. */
interface CompiledRule {
  /** Its id. */
  readonly id: string;
  /** Its provider's name. */
  readonly name: string;
  /** Its provider. */
  readonly provider: CaptchaProvider;
  /** Its condition, or none (a profile alone). */
  readonly test: ((input: RuleInput) => boolean) | undefined;
  /** Its profile, or none. */
  readonly profile: string | undefined;
  /** Its action, or none. */
  readonly action: string | undefined;
  /** What the provider is asked to check. */
  readonly expect: CaptchaExpectation;
  /** How long a pass is remembered, in ms; `0` for not at all. */
  readonly rememberMs: number;
  /** Whether it is in dry run. */
  readonly dryRun: boolean;
}

/** A policy's `captcha` section, compiled. */
interface CompiledCaptcha {
  /** The rules on, in order. */
  readonly rules: readonly CompiledRule[];
  /** The header, lower case, or none. */
  readonly header: string | undefined;
  /** Whether the provider's own field is read. */
  readonly field: boolean;
  /** The JSON field, or none. */
  readonly jsonField: string | undefined;
}

/** No rules. */
const NO_RULES: CompiledCaptcha = Object.freeze({
  rules: Object.freeze([]),
  header: DEFAULT_CAPTCHA_HEADER,
  field: true,
  jsonField: DEFAULT_CAPTCHA_JSON_FIELD,
});

/** The answer for a request no rule covers. */
export const NO_CAPTCHA: CaptchaCheck = Object.freeze({
  outcome: "none",
  rule: undefined,
  provider: undefined,
  dryRun: false,
  reason: undefined,
  score: undefined,
  problem: undefined,
  cookie: undefined,
});

/** What the gate needs from the engine. */
export interface CaptchaGateOptions {
  /** The providers. */
  readonly providers: CaptchaProviders;
  /** The challenge flow's clearance secret, the remembered pass's key when the providers have none. */
  readonly flowSecret: string | undefined;
  /** Signals an outcome (`captcha.passed`, …) under the request's facts, with the provider's name. */
  readonly signal: (
    facts: RequestFacts,
    event: string,
    provider: string,
  ) => void;
  /** Where a provider error is logged. */
  readonly logger: Logger;
  /** The clock, epoch ms. */
  readonly now: () => number;
}

/** The section of a compiled policy. */
function sectionOf(policy: CompiledPolicy): CaptchaPolicy | undefined {
  return (policy.source as { captcha?: CaptchaPolicy }).captcha;
}

/** Whether a compiled policy has a CAPTCHA rule that is on. */
export function hasCaptchaRules(policy: CompiledPolicy): boolean {
  return (sectionOf(policy)?.rules ?? []).some((rule) => rule.mode !== "off");
}

/** What the provider is told of the request. */
function contextOf(request: Request, facts: RequestFacts): ChallengeContext {
  let hostname = "";
  try {
    hostname = new URL(request.url).hostname;
  } catch {
    // A request without an absolute URL names no host.
  }
  return { client: facts.client, risk: 0, hostname };
}

/** Whether `value` is a promise-like. */
function isThenable<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/** The gate an engine with `captcha` holds. */
export class CaptchaGate {
  /** Each policy's section, compiled once. */
  readonly #compiled = new WeakMap<CompiledPolicy, CompiledCaptcha>();
  /** The remembered pass's key. */
  readonly #secret: string | undefined;

  constructor(
    /** The engine's options for the gate. */
    readonly options: CaptchaGateOptions,
  ) {
    this.#secret = options.providers.secret ?? options.flowSecret;
  }

  /**
   * Compiles `policy`'s section against the providers. Throws a
   * `ConfigError` listing every rule that names an unknown provider, asks a
   * provider for a score or an action its answers lack, or remembers a pass
   * with no key to sign it. `what` names the caller (`createSecurity()`).
   */
  compile(policy: CompiledPolicy, what: string): void {
    if (this.#compiled.has(policy)) return;
    const section = sectionOf(policy);
    if (section === undefined) {
      this.#compiled.set(policy, NO_RULES);
      return;
    }
    const { providers, testMode } = this.options.providers;
    const problems: string[] = [];
    const rules: CompiledRule[] = [];
    const policyDryRun = policy.source.mode === "dryRun";
    (section.rules ?? []).forEach((rule: CaptchaRulePolicy, i) => {
      if (rule.mode === "off") return;
      const at = `captcha.rules[${i}] (${rule.id})`;
      const provider = providers.get(rule.provider);
      if (provider === undefined) {
        problems.push(
          `${at}: provider ${JSON.stringify(rule.provider)} is not registered (captchaProviders() has ${[...providers.keys()].join(", ")})`,
        );
        return;
      }
      if (rule.minScore !== undefined && !provider.answers.score) {
        problems.push(
          `${at}: minScore needs a provider whose answers carry a score; ${rule.provider} answers none`,
        );
      }
      if (rule.action !== undefined && !provider.answers.action) {
        problems.push(
          `${at}: action needs a provider whose answers name one; ${rule.provider} answers none`,
        );
      }
      const rememberMs =
        rule.remember === undefined
          ? 0
          : toDurationMs(rule.remember, `${at}.remember`);
      if (rememberMs > 0 && this.#secret === undefined) {
        problems.push(
          `${at}: remember needs a key to sign the pass: pass captchaProviders()'s secret, or createSecurity's challenge`,
        );
      }
      rules.push(
        Object.freeze({
          id: rule.id,
          name: rule.provider,
          provider,
          test:
            rule.when === undefined
              ? undefined
              : compileRuleCondition(rule.when).test,
          profile: rule.profile,
          action: rule.action,
          expect: Object.freeze({
            ...(rule.action === undefined ? {} : { action: rule.action }),
            ...(rule.minScore === undefined ? {} : { minScore: rule.minScore }),
            ...(testMode === undefined ? {} : { testMode }),
          }),
          rememberMs,
          dryRun:
            rule.mode === "dryRun" || (rule.mode === undefined && policyDryRun),
        }),
      );
    });
    if (problems.length > 0) {
      throw new ConfigError(
        `${what}: the policy's CAPTCHA rules do not fit the providers: ${problems.join("; ")}`,
      );
    }
    const token = section.token ?? {};
    this.#compiled.set(
      policy,
      Object.freeze({
        rules: Object.freeze(rules),
        header:
          token.header === false
            ? undefined
            : (token.header ?? DEFAULT_CAPTCHA_HEADER).toLowerCase(),
        field: token.field ?? true,
        jsonField:
          token.jsonField === false
            ? undefined
            : (token.jsonField ?? DEFAULT_CAPTCHA_JSON_FIELD),
      }),
    );
  }

  /** The section of `policy`, compiled (compiling it on first need). */
  #of(policy: CompiledPolicy): CompiledCaptcha {
    let compiled = this.#compiled.get(policy);
    if (compiled === undefined) {
      this.compile(policy, "createSecurity()");
      compiled = this.#compiled.get(policy) ?? NO_RULES;
    }
    return compiled;
  }

  /** The first rule that covers `facts`, or `undefined`. */
  #ruleFor(
    compiled: CompiledCaptcha,
    facts: RequestFacts,
  ): CompiledRule | undefined {
    let input: RuleInput | undefined;
    for (const rule of compiled.rules) {
      if (rule.profile !== undefined && rule.profile !== facts.profile)
        continue;
      if (rule.test !== undefined) {
        input ??= new RuleInput(facts);
        if (!rule.test(input)) continue;
      }
      return rule;
    }
    return undefined;
  }

  /** The rule of `policy` that covers `facts` (its id, provider and mode), for `explain()`. */
  covering(
    policy: CompiledPolicy,
    facts: RequestFacts,
  ):
    | {
        readonly id: string;
        readonly provider: string;
        readonly dryRun: boolean;
      }
    | undefined {
    const rule = this.#ruleFor(this.#of(policy), facts);
    return rule === undefined
      ? undefined
      : { id: rule.id, provider: rule.name, dryRun: rule.dryRun };
  }

  /**
   * Checks an admitted request against `policy`'s rules: {@link NO_CAPTCHA}
   * at once when none covers it, otherwise the token verified (or a
   * remembered pass read) and the outcome signalled. Never rejects: a
   * provider that throws is `unavailable`, logged.
   */
  check(
    policy: CompiledPolicy,
    facts: RequestFacts,
    request: Request,
    tokens: CaptchaTokenReader,
  ): CaptchaCheck | Promise<CaptchaCheck> {
    const compiled = this.#of(policy);
    if (compiled.rules.length === 0) return NO_CAPTCHA;
    const rule = this.#ruleFor(compiled, facts);
    if (rule === undefined) return NO_CAPTCHA;
    if (rule.rememberMs > 0 && this.#remembered(rule, facts)) {
      return this.#result(
        rule,
        "remembered",
        undefined,
        undefined,
        undefined,
        undefined,
      );
    }
    const token = this.#token(compiled, rule, tokens);
    if (token === undefined) {
      return this.#refusal(
        compiled,
        rule,
        facts,
        request,
        "required",
        "missing",
        undefined,
      );
    }
    return this.#verify(compiled, rule, facts, request, token);
  }

  /** The request's token: the header's, the provider's field, the JSON field, the first present. */
  #token(
    compiled: CompiledCaptcha,
    rule: CompiledRule,
    tokens: CaptchaTokenReader,
  ): string | undefined {
    if (compiled.header !== undefined) {
      const value = tokens.header(compiled.header);
      if (typeof value === "string" && value !== "") return value;
    }
    if (compiled.field) {
      const value = tokens.field(rule.provider.field);
      if (typeof value === "string" && value !== "") return value;
    }
    if (compiled.jsonField !== undefined) {
      const value = tokens.field(compiled.jsonField);
      if (typeof value === "string" && value !== "") return value;
    }
    return undefined;
  }

  /** Verifies `token` for `rule`. */
  async #verify(
    compiled: CompiledCaptcha,
    rule: CompiledRule,
    facts: RequestFacts,
    request: Request,
    token: string,
  ): Promise<CaptchaCheck> {
    let reason: CaptchaFailure | undefined;
    let score: number | undefined;
    let unavailable: boolean;
    try {
      const assessment = await rule.provider.assess(
        token,
        rule.expect,
        contextOf(request, facts),
      );
      score = assessment.score;
      unavailable = assessment.unavailable;
      reason = assessment.ok ? undefined : (assessment.reason ?? "rejected");
    } catch (error) {
      this.options.logger.error(
        `@bunnery/security: the CAPTCHA provider ${rule.name} threw; the token was not verified`,
        { error },
      );
      reason = "unavailable";
      unavailable = true;
    }
    if (reason === undefined) {
      this.options.signal(facts, CAPTCHA_PASSED_EVENT, rule.name);
      return this.#result(
        rule,
        "passed",
        undefined,
        score,
        undefined,
        rule.rememberMs > 0
          ? this.#rememberCookie(rule, facts, request)
          : undefined,
      );
    }
    this.options.signal(
      facts,
      unavailable ? CAPTCHA_UNAVAILABLE_EVENT : CAPTCHA_FAILED_EVENT,
      rule.name,
    );
    return this.#refusal(
      compiled,
      rule,
      facts,
      request,
      unavailable ? "unavailable" : "failed",
      reason,
      score,
    );
  }

  /** The refusal for `outcome`, or the outcome alone in dry run. */
  #refusal(
    compiled: CompiledCaptcha,
    rule: CompiledRule,
    facts: RequestFacts,
    request: Request,
    outcome: "required" | "failed" | "unavailable",
    reason: CaptchaFailure,
    score: number | undefined,
  ): CaptchaCheck | Promise<CaptchaCheck> {
    if (rule.dryRun) {
      return this.#result(rule, outcome, reason, score, undefined, undefined);
    }
    const code: CaptchaProblemCode =
      outcome === "required"
        ? "captcha_required"
        : outcome === "failed"
          ? "captcha_failed"
          : "captcha_unavailable";
    const status = outcome === "unavailable" ? 503 : 403;
    const build = (data: unknown): CaptchaCheck =>
      this.#result(
        rule,
        outcome,
        reason,
        score,
        {
          type: "about:blank",
          title: status === 503 ? "Service Unavailable" : "Forbidden",
          status,
          code,
          captcha: {
            providers: [
              {
                provider: rule.name,
                field: rule.provider.field,
                ...(rule.action === undefined ? {} : { action: rule.action }),
                data,
              },
            ],
            ...(compiled.header === undefined
              ? {}
              : { header: compiled.header }),
          },
        },
        undefined,
      );
    let descriptor: ChallengeDescriptor | Promise<ChallengeDescriptor>;
    try {
      descriptor = rule.provider.issue(contextOf(request, facts));
    } catch (error) {
      this.#issueFailed(rule, error);
      return build(null);
    }
    if (isThenable(descriptor)) {
      return Promise.resolve(descriptor).then(
        (issued) => build(issued.data ?? null),
        (error: unknown) => {
          this.#issueFailed(rule, error);
          return build(null);
        },
      );
    }
    return build(descriptor.data ?? null);
  }

  /** Logs a provider whose `issue()` failed. */
  #issueFailed(rule: CompiledRule, error: unknown): void {
    this.options.logger.error(
      `@bunnery/security: the CAPTCHA provider ${rule.name} could not issue a challenge; the refusal names it without one`,
      { error },
    );
  }

  /** One {@link CaptchaCheck}. */
  #result(
    rule: CompiledRule,
    outcome: CaptchaOutcome,
    reason: CaptchaFailure | undefined,
    score: number | undefined,
    problem: CaptchaProblem | undefined,
    cookie: string | undefined,
  ): CaptchaCheck {
    return {
      outcome,
      rule: rule.id,
      provider: rule.name,
      dryRun: rule.dryRun,
      reason,
      score,
      problem,
      cookie,
    };
  }

  /** The key `rule`'s passes are signed with: the secret bound to the rule's id. */
  #keyFor(rule: CompiledRule): string {
    return `${this.#secret ?? ""}\u0000captcha:${rule.id}`;
  }

  /** Whether the request carries a remembered pass for `rule`, valid for its client. */
  #remembered(rule: CompiledRule, facts: RequestFacts): boolean {
    const { cookie, header } = this.options.providers;
    const token =
      clearanceToken(facts.headers, `__Host-${cookie}`, header) ??
      clearanceToken(facts.headers, cookie, header);
    if (token === undefined) return false;
    return (
      clearanceRefusal(
        this.#keyFor(rule),
        token,
        { client: facts.client, userAgent: facts.headers["user-agent"] ?? "" },
        this.options.now(),
      ) === undefined
    );
  }

  /** The `Set-Cookie` value of a remembered pass for `rule`. */
  #rememberCookie(
    rule: CompiledRule,
    facts: RequestFacts,
    request: Request,
  ): string {
    const https = request.url.startsWith("https:");
    const token = mintClearance(
      this.#keyFor(rule),
      { client: facts.client, userAgent: facts.headers["user-agent"] ?? "" },
      this.options.now() + rule.rememberMs,
    );
    const { cookie } = this.options.providers;
    return serializeCookie(https ? `__Host-${cookie}` : cookie, token, {
      path: "/",
      httpOnly: true,
      secure: https,
      sameSite: "lax",
      maxAge: Math.max(1, Math.floor(rule.rememberMs / 1000)),
    });
  }
}

/** The answer to a refused {@link CaptchaCheck}: its problem as `application/problem+json`. */
export function captchaResponse(problem: CaptchaProblem): Response {
  return new Response(JSON.stringify(problem), {
    status: problem.status,
    headers:
      problem.status === 503
        ? {
            "content-type": "application/problem+json",
            "cache-control": "no-store",
            "retry-after": "5",
          }
        : {
            "content-type": "application/problem+json",
            "cache-control": "no-store",
          },
  });
}
