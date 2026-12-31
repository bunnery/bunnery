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
import { readError } from "@bunnery/contract";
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
import type { Decision } from "../engine/decision";
import { isThenable, noneThenable } from "../engine/maybe";
import type { RequestFacts } from "../engine/facts";
import type { CompiledPolicy } from "../policy/compile";
import { compileRuleCondition, RuleInput } from "../rules/compile";
import { ProviderBreaker } from "./breaker";
import type { CaptchaProviderStatus } from "./breaker";
import type { CaptchaProviders } from "./providers";
import type { CaptchaRequirement } from "./requirement";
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
/** The event a pass escalated to a second provider signals. */
export const CAPTCHA_ESCALATED_EVENT = "captcha.escalated";

/** The header a client names its token's provider in, among a rule's alternatives. */
export const CAPTCHA_PROVIDER_HEADER = "x-captcha-provider";

/** The rule id a request decided `captcha` that no CAPTCHA rule covers is checked under. */
export const FALLBACK_RULE_ID = "captcha";

/** How often a provider that refuses our own request is logged. */
const MISCONFIGURED_LOG_INTERVAL = 60_000;

/**
 * What the gate made of a request:
 *
 * - `none`: no rule covers it;
 * - `passed`: its token was verified;
 * - `remembered`: it carries a remembered pass for the rule;
 * - `required`: it carries no token;
 * - `failed`: its token was refused;
 * - `unavailable`: the provider could not answer, or refused our own request;
 * - `unverified`: the provider could not answer and the rule's
 *   `onUnavailable: "open"` let the request through, its token unjudged;
 * - `escalated`: the token passed with a middling score, and the rule's
 *   `escalate` asks for its second provider's token.
 */
export type CaptchaOutcome =
  | "none"
  | "passed"
  | "remembered"
  | "required"
  | "failed"
  | "unavailable"
  | "unverified"
  | "escalated";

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
  readonly data: NonNullable<ChallengeDescriptor["data"]> | null;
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
  /** The provider that judged the token (or the rule's first), by its name in `captchaProviders()`. */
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
  /** A text field of the parsed body (a form's or a JSON object's); `undefined` when there is none or it is not text. */
  readonly field: (name: string) => string | undefined;
}

/** What a refusal tells the client of one provider: its descriptor's data, or `null`. */
type IssuedData = ChallengeDescriptor["data"] | null;

/** One provider a rule accepts a token from, compiled. */
interface Choice {
  /** Its name in `captchaProviders()`. */
  readonly name: string;
  /** The provider. */
  readonly provider: CaptchaProvider;
  /** What it is asked to check: the rule's action and score, where its answers carry them. */
  readonly expect: CaptchaExpectation;
  /** The rule's action, when its answers name one (for the refusal's entry). */
  readonly action: string | undefined;
  /** The provider's form field, read once at setup (the providers differ in shape). */
  readonly field: string;
  /** Its breaker. */
  readonly breaker: ProviderBreaker;
}

/** A rule, compiled. */
interface CompiledRule {
  /** Its id. */
  readonly id: string;
  /** Its providers, in order: the first is its own, the rest alternatives. */
  readonly choices: readonly Choice[];
  /** Its condition, or none (a profile alone). */
  readonly test: ((input: RuleInput) => boolean) | undefined;
  /** Its profile, or none. */
  readonly profile: string | undefined;
  /** How long a pass is remembered, in ms; `0` for not at all. */
  readonly rememberMs: number;
  /** Whether it is in dry run. */
  readonly dryRun: boolean;
  /** What an outage does: refuse, let through, or ask for {@link fallback}. */
  readonly onUnavailable: "closed" | "open" | "fallback";
  /** The fallback provider, for `onUnavailable: { fallback }`. */
  readonly fallback: Choice | undefined;
  /** The provider a middling score is escalated to. */
  readonly escalateTo: Choice | undefined;
  /** The score under which a pass is escalated. */
  readonly escalateBelow: number;
  /**
   * When it asks: `always`; `onRisk` (the decision's risk reaches
   * {@link riskAt}); `decided`, only for a request the engine decided
   * `captcha` (`require: { afterFailures }`, whose CAPTCHA bans decide it,
   * and `"onChallenge"`, whose challenges the engine turns into it).
   */
  readonly require: "always" | "onRisk" | "decided";
  /** Whether a challenge it covers is answered with a token instead (`require: "onChallenge"`). */
  readonly inline: boolean;
  /** With `onRisk`, the risk that asks. */
  readonly riskAt: number;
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
  /** The ids of the rules turned off (`mode: "off"`), which a route requiring one by id does not ask. */
  readonly off: ReadonlySet<string>;
}

/** No rules. */
const NO_RULES: CompiledCaptcha = Object.freeze({
  rules: Object.freeze([]),
  header: DEFAULT_CAPTCHA_HEADER,
  field: true,
  jsonField: DEFAULT_CAPTCHA_JSON_FIELD,
  off: new Set<string>(),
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

/** What a `captcha.*` signal carries beside the provider, for the analytics. One shape for every outcome. */
export interface CaptchaSignalDetail {
  /** Why the token failed, or why the provider could not answer; `undefined` on a pass. */
  readonly reason: CaptchaFailure | undefined;
  /** The answer's score, when it carried one. */
  readonly score: number | undefined;
  /** The rule's action, when the provider's answers name one. */
  readonly action: string | undefined;
}

/** What the gate needs from the engine. */
export interface CaptchaGateOptions {
  /** The providers. */
  readonly providers: CaptchaProviders;
  /** The challenge flow's clearance secret, the remembered pass's key when the providers have none. */
  readonly flowSecret: string | undefined;
  /** Signals an outcome (`captcha.passed`, …) under the request's facts, with the provider's name and what the check learned. */
  readonly signal: (
    facts: RequestFacts,
    event: string,
    provider: string,
    detail: CaptchaSignalDetail,
  ) => void;
  /** Raises the `captcha.unavailable` warning, when a provider's breaker opens. */
  readonly warn: (provider: string, message: string) => void;
  /** Where a provider error is logged. */
  readonly logger: Logger;
  /** The clock, epoch ms. */
  readonly now: () => number;
}

/** The section of a compiled policy. */
function sectionOf(policy: CompiledPolicy): CaptchaPolicy | undefined {
  return policy.source.captcha;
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
  return {
    client: facts.client,
    risk: 0,
    hostname,
    userAgent: facts.headers["user-agent"] ?? "",
  };
}

/**
 * Whether `rule`'s `require` asks a request admitted with `decision`:
 * always for a request decided `captcha`, else unless the rule asks only
 * when decided, or on a risk the decision does not reach.
 */
function asks(rule: CompiledRule, decision: Decision | undefined): boolean {
  if (decision?.action === "captcha" || rule.require === "always") return true;
  return rule.require === "onRisk" && (decision?.risk ?? 0) >= rule.riskAt;
}

/** A token, and the provider it names (by its field or the provider header), if any. */
interface ReadToken {
  /** The token. */
  readonly token: string;
  /** The provider it names. */
  readonly choice: Choice | undefined;
}

/** The gate an engine with `captcha` holds. */
export class CaptchaGate {
  /** Each policy's section, compiled once. */
  readonly #compiled = new WeakMap<CompiledPolicy, CompiledCaptcha>();
  /** The remembered pass's key. */
  readonly #secret: string | undefined;
  /** Each provider's breaker, by name, kept across policies. */
  readonly #breakers = new Map<string, ProviderBreaker>();
  /** When each provider's misconfiguration was last logged. */
  readonly #misconfiguredAt = new Map<string, number>();
  /**
   * What asks a request the engine decided `captcha` that no rule covers
   * (a list entry's, a request rule's, a counted rule's): the first
   * provider registered, with no action or score.
   */
  #fallbackRule: CompiledRule | undefined;
  /** Each route's `{ provider, action, minScore }` requirement, compiled once. */
  readonly #required = new WeakMap<object, CompiledRule>();
  /** The rule ids a route required that a policy lacks, logged once per policy. */
  readonly #missing = new WeakMap<CompiledPolicy, Set<string>>();

  constructor(
    /** The engine's options for the gate. */
    readonly options: CaptchaGateOptions,
  ) {
    this.#secret = options.providers.secret ?? options.flowSecret;
    for (const name of options.providers.providers.keys()) {
      this.#breakers.set(
        name,
        new ProviderBreaker(name, options.providers.breaker),
      );
    }
  }

  /** Each provider's breaker state, for `security.status().captcha`. */
  status(): { readonly providers: readonly CaptchaProviderStatus[] } {
    const now = this.options.now();
    return {
      providers: [...this.#breakers.values()].map((breaker) =>
        breaker.status(
          now,
          this.options.providers.providers.get(breaker.name)!,
        ),
      ),
    };
  }

  /**
   * Compiles `policy`'s section against the providers. Throws a
   * `ConfigError` listing every rule that names an unknown provider, asks its
   * first provider for a score or an action its answers lack, escalates or
   * falls back wrongly, or remembers a pass with no key to sign it. `what`
   * names the caller (`createSecurity()`).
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
    const registered = [...providers.keys()].join(", ");
    const off = new Set<string>();
    (section.rules ?? []).forEach((rule: CaptchaRulePolicy, i) => {
      if (rule.mode === "off") {
        off.add(rule.id);
        return;
      }
      const at = `captcha.rules[${i}] (${rule.id})`;
      const choice = (
        name: string,
        minScore: number | undefined,
      ): Choice | undefined => {
        const provider = providers.get(name);
        if (provider === undefined) {
          problems.push(
            `${at}: provider ${JSON.stringify(name)} is not registered (captchaProviders() has ${registered})`,
          );
          return undefined;
        }
        const action = provider.answers.action ? rule.action : undefined;
        const score = provider.answers.score ? minScore : undefined;
        return Object.freeze({
          name,
          provider,
          action,
          field: provider.field,
          expect: Object.freeze({
            ...(action === undefined ? {} : { action }),
            ...(score === undefined ? {} : { minScore: score }),
            ...(testMode === undefined ? {} : { testMode }),
          }),
          breaker:
            this.#breakers.get(name) ??
            new ProviderBreaker(name, this.options.providers.breaker),
        });
      };
      const names =
        typeof rule.provider === "string" ? [rule.provider] : rule.provider;
      const choices = names
        .map((name) => choice(name, rule.minScore))
        .filter((c): c is Choice => c !== undefined);
      const first = choices[0];
      if (first === undefined || choices.length !== names.length) return;
      if (rule.minScore !== undefined && !first.provider.answers.score) {
        problems.push(
          `${at}: minScore needs a provider whose answers carry a score; ${first.name} answers none`,
        );
      }
      if (rule.action !== undefined && !first.provider.answers.action) {
        problems.push(
          `${at}: action needs a provider whose answers name one; ${first.name} answers none`,
        );
      }
      let escalateTo: Choice | undefined;
      if (rule.escalate !== undefined) {
        if (!first.provider.answers.score) {
          problems.push(
            `${at}: escalate needs a first provider whose answers carry a score; ${first.name} answers none`,
          );
        } else if (rule.escalate.to === first.name) {
          problems.push(
            `${at}: escalate.to names the rule's own provider, ${first.name}; name a second, interactive one`,
          );
        } else {
          escalateTo = choice(rule.escalate.to, undefined);
        }
      }
      let fallback: Choice | undefined;
      const onUnavailable = rule.onUnavailable ?? "closed";
      if (typeof onUnavailable === "object") {
        if (onUnavailable.fallback === first.name) {
          problems.push(
            `${at}: onUnavailable.fallback names the rule's own provider, ${first.name}; name another`,
          );
        } else {
          fallback = choice(onUnavailable.fallback, undefined);
        }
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
          choices: Object.freeze(choices),
          test:
            rule.when === undefined
              ? undefined
              : compileRuleCondition(rule.when).test,
          profile: rule.profile,
          rememberMs,
          dryRun:
            rule.mode === "dryRun" || (rule.mode === undefined && policyDryRun),
          onUnavailable:
            typeof onUnavailable === "object" ? "fallback" : onUnavailable,
          fallback,
          escalateTo,
          escalateBelow: rule.escalate?.below ?? 0,
          require:
            rule.require === undefined || rule.require === "always"
              ? "always"
              : rule.require === "onRisk"
                ? "onRisk"
                : "decided",
          inline: rule.require === "onChallenge",
          riskAt: rule.riskAt ?? Number.POSITIVE_INFINITY,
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
        off,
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

  /**
   * The first rule that covers `facts` and asks, or `undefined`. For a
   * request the engine decided `captcha`, the first that covers it,
   * whatever its `require`, else {@link #fallback}; otherwise the first
   * `always` rule, or `onRisk` one whose risk the decision reaches.
   */
  #ruleFor(
    compiled: CompiledCaptcha,
    facts: RequestFacts,
    decision: Decision | undefined,
  ): CompiledRule | undefined {
    const decided = decision?.action === "captcha";
    let input: RuleInput | undefined;
    for (const rule of compiled.rules) {
      if (!asks(rule, decision)) continue;
      if (rule.profile !== undefined && rule.profile !== facts.profile)
        continue;
      if (rule.test !== undefined) {
        input ??= new RuleInput(facts);
        if (!rule.test(input)) continue;
      }
      return rule;
    }
    return decided ? this.#fallback() : undefined;
  }

  /**
   * The rule a route requires in code: the policy's rule of that id,
   * whatever its paths and profile (`undefined` when the policy turned it
   * off; its `require` still says when it asks), or one built once from the
   * provider, action and score asked. A rule id the policy lacks asks with
   * the first provider, logged once per policy, so a policy change never
   * opens the route. Throws a `ConfigError` for a provider that is not
   * registered, or an action or score its answers lack.
   */
  #requiredRule(
    policy: CompiledPolicy,
    compiled: CompiledCaptcha,
    required: CaptchaRequirement,
  ): CompiledRule | undefined {
    if (typeof required === "string") {
      const found = compiled.rules.find((rule) => rule.id === required);
      if (found !== undefined) return found;
      if (compiled.off.has(required)) return undefined;
      const fallback = this.#fallback();
      let missing = this.#missing.get(policy);
      if (missing === undefined) {
        missing = new Set();
        this.#missing.set(policy, missing);
      }
      if (!missing.has(required)) {
        missing.add(required);
        this.options.logger.error(
          `@bunnery/security: the CAPTCHA rule ${JSON.stringify(required)} a route requires is not in the policy; the route asks with ${fallback?.choices[0]?.name ?? "no provider"} instead`,
          { rule: required },
        );
      }
      return fallback;
    }
    const { provider: asked, action, minScore } = required;
    if (asked === undefined && action === undefined && minScore === undefined) {
      return this.#fallback();
    }
    const cached = this.#required.get(required);
    if (cached !== undefined) return cached;
    const { providers, testMode } = this.options.providers;
    const name = asked ?? providers.keys().next().value;
    const provider = name === undefined ? undefined : providers.get(name);
    const what = "@bunnery/security: a route's CAPTCHA requirement";
    if (name === undefined || provider === undefined) {
      throw new ConfigError(
        `${what} names provider ${JSON.stringify(asked)}, which is not registered (captchaProviders() has ${[...providers.keys()].join(", ")})`,
      );
    }
    if (minScore !== undefined && !provider.answers.score) {
      throw new ConfigError(
        `${what} asks for minScore, but ${name}'s answers carry no score`,
      );
    }
    if (action !== undefined && !provider.answers.action) {
      throw new ConfigError(
        `${what} asks for an action, but ${name}'s answers name none`,
      );
    }
    const choice: Choice = Object.freeze({
      name,
      provider,
      action,
      field: provider.field,
      expect: Object.freeze({
        ...(action === undefined ? {} : { action }),
        ...(minScore === undefined ? {} : { minScore }),
        ...(testMode === undefined ? {} : { testMode }),
      }),
      breaker:
        this.#breakers.get(name) ??
        new ProviderBreaker(name, this.options.providers.breaker),
    });
    const rule: CompiledRule = Object.freeze({
      id: FALLBACK_RULE_ID,
      choices: Object.freeze([choice]),
      test: undefined,
      profile: undefined,
      rememberMs: 0,
      dryRun: false,
      onUnavailable: "closed",
      fallback: undefined,
      escalateTo: undefined,
      escalateBelow: 0,
      require: "always",
      inline: false,
      riskAt: Number.POSITIVE_INFINITY,
    });
    this.#required.set(required, rule);
    return rule;
  }

  /** The rule for a request decided `captcha` that no rule covers, built once. */
  #fallback(): CompiledRule | undefined {
    if (this.#fallbackRule !== undefined) return this.#fallbackRule;
    const { providers, testMode, breaker } = this.options.providers;
    const [name, provider] = providers.entries().next().value ?? [];
    if (name === undefined || provider === undefined) return undefined;
    const choice: Choice = Object.freeze({
      name,
      provider,
      action: undefined,
      field: provider.field,
      expect: Object.freeze(testMode === undefined ? {} : { testMode }),
      breaker: this.#breakers.get(name) ?? new ProviderBreaker(name, breaker),
    });
    this.#fallbackRule = Object.freeze({
      id: FALLBACK_RULE_ID,
      choices: Object.freeze([choice]),
      test: undefined,
      profile: undefined,
      rememberMs: 0,
      dryRun: false,
      onUnavailable: "closed",
      fallback: undefined,
      escalateTo: undefined,
      escalateBelow: 0,
      require: "decided",
      inline: false,
      riskAt: Number.POSITIVE_INFINITY,
    });
    return this.#fallbackRule;
  }

  /**
   * Whether a rule of `policy` with `require: "onChallenge"` covers
   * `facts`: the engine then decides `captcha` where it would challenge.
   */
  inline(policy: CompiledPolicy, facts: RequestFacts): boolean {
    const compiled = this.#of(policy);
    let input: RuleInput | undefined;
    for (const rule of compiled.rules) {
      if (!rule.inline) continue;
      if (rule.profile !== undefined && rule.profile !== facts.profile)
        continue;
      if (rule.test !== undefined) {
        input ??= new RuleInput(facts);
        if (!rule.test(input)) continue;
      }
      return true;
    }
    return false;
  }

  /** The rule of `policy` that covers `facts` (its id, first provider and mode), for `explain()`. */
  covering(
    policy: CompiledPolicy,
    facts: RequestFacts,
    decision?: Decision,
  ):
    | {
        readonly id: string;
        readonly provider: string;
        readonly dryRun: boolean;
      }
    | undefined {
    const rule = this.#ruleFor(this.#of(policy), facts, decision);
    return rule === undefined
      ? undefined
      : {
          id: rule.id,
          provider: rule.choices.map((c) => c.name).join(" or "),
          dryRun: rule.dryRun,
        };
  }

  /**
   * Checks an admitted request against `policy`'s rules: {@link NO_CAPTCHA}
   * at once when none covers it, otherwise the token verified (or a
   * remembered pass read) and the outcome signalled. `decision`, the one
   * the request was admitted with, lets the rules that ask only when it
   * says so (`captcha`, its risk) ask. Never rejects: a provider that
   * throws is `unavailable`, logged.
   */
  check(
    policy: CompiledPolicy,
    facts: RequestFacts,
    request: Request,
    tokens: CaptchaTokenReader,
    decision?: Decision,
    required?: CaptchaRequirement,
  ): CaptchaCheck | Promise<CaptchaCheck> {
    const compiled = this.#of(policy);
    let rule: CompiledRule | undefined;
    if (required !== undefined) {
      rule = this.#requiredRule(policy, compiled, required);
      // A policy rule required by id keeps its `require`; the others always ask.
      if (
        typeof required === "string" &&
        rule !== undefined &&
        rule !== this.#fallbackRule &&
        !asks(rule, decision)
      ) {
        rule = undefined;
      }
    } else if (compiled.rules.length > 0 || decision?.action === "captcha") {
      rule = this.#ruleFor(compiled, facts, decision);
    }
    if (rule === undefined) return NO_CAPTCHA;
    const first = rule.choices[0];
    if (rule.rememberMs > 0 && this.#remembered(rule, facts)) {
      return this.#result(rule, first, "remembered");
    }
    const now = this.options.now();
    const read = this.#token(compiled, rule, tokens);
    if (read === undefined) {
      const up = this.#up(rule, now);
      if (up.length === 0) {
        this.#signal(facts, CAPTCHA_UNAVAILABLE_EVENT, first, "unavailable");
        return this.#unavailable(compiled, rule, first, facts, request, false);
      }
      return this.#refusal(compiled, rule, facts, request, {
        outcome: "required",
        reason: "missing",
        choice: first,
        offer: up,
      });
    }
    let choice = read.choice;
    if (choice !== undefined && choice === rule.fallback) {
      if (!rule.choices.some((c) => c.breaker.troubled(now))) {
        // A fallback is accepted only while the rule's own providers fail.
        return this.#refusal(compiled, rule, facts, request, {
          outcome: "required",
          reason: "rejected",
          choice: first,
          offer: this.#up(rule, now),
        });
      }
    } else if (choice === undefined) {
      choice = this.#up(rule, now)[0];
      if (choice === undefined) {
        this.#signal(facts, CAPTCHA_UNAVAILABLE_EVENT, first, "unavailable");
        return this.#unavailable(compiled, rule, first, facts, request, false);
      }
    }
    if (!choice.breaker.allow(now)) {
      this.#signal(facts, CAPTCHA_UNAVAILABLE_EVENT, choice, "unavailable");
      return this.#unavailable(compiled, rule, choice, facts, request, false);
    }
    return this.#verify(compiled, rule, choice, facts, request, read.token);
  }

  /** Signals `event` for `choice`, with what the check learned. */
  #signal(
    facts: RequestFacts,
    event: string,
    choice: Choice,
    reason: CaptchaFailure | undefined,
    score?: number,
  ): void {
    this.options.signal(facts, event, choice.name, {
      reason,
      score,
      action: choice.action,
    });
  }

  /** The rule's providers whose breakers are not open, in order. */
  #up(rule: CompiledRule, now: number): Choice[] {
    return rule.choices.filter((c) => !c.breaker.down(now));
  }

  /**
   * The request's token, the first present: the header's (its provider
   * named by the provider header), each accepted provider's own field, the
   * JSON field.
   */
  #token(
    compiled: CompiledCaptcha,
    rule: CompiledRule,
    tokens: CaptchaTokenReader,
  ): ReadToken | undefined {
    if (compiled.header !== undefined) {
      const value = tokens.header(compiled.header);
      if (typeof value === "string" && value !== "") {
        const named = tokens.header(CAPTCHA_PROVIDER_HEADER);
        return {
          token: value,
          choice:
            typeof named === "string" ? this.#accepted(rule, named) : undefined,
        };
      }
    }
    if (compiled.field) {
      for (const choice of rule.choices) {
        const value = tokens.field(choice.field);
        if (value !== undefined && value !== "") {
          return { token: value, choice };
        }
      }
      for (const choice of [rule.escalateTo, rule.fallback]) {
        if (choice === undefined) continue;
        const value = tokens.field(choice.field);
        if (value !== undefined && value !== "") {
          return { token: value, choice };
        }
      }
    }
    if (compiled.jsonField !== undefined) {
      const value = tokens.field(compiled.jsonField);
      if (value !== undefined && value !== "") {
        return { token: value, choice: undefined };
      }
    }
    return undefined;
  }

  /** The accepted provider named `name`, if the rule accepts it. */
  #accepted(rule: CompiledRule, name: string): Choice | undefined {
    for (const choice of rule.choices) if (choice.name === name) return choice;
    if (rule.escalateTo?.name === name) return rule.escalateTo;
    if (rule.fallback?.name === name) return rule.fallback;
    return undefined;
  }

  /** Verifies `token` with `choice`. */
  async #verify(
    compiled: CompiledCaptcha,
    rule: CompiledRule,
    choice: Choice,
    facts: RequestFacts,
    request: Request,
    token: string,
  ): Promise<CaptchaCheck> {
    let reason: CaptchaFailure | undefined;
    let score: number | undefined;
    let unavailable: boolean;
    let code: string | undefined;
    try {
      const assessment = await choice.provider.assess(
        token,
        choice.expect,
        contextOf(request, facts),
      );
      score = assessment.score;
      unavailable = assessment.unavailable;
      reason = assessment.ok ? undefined : (assessment.reason ?? "rejected");
      code = assessment.codes[0];
    } catch (error) {
      this.options.logger.error(
        `@bunnery/security: the CAPTCHA provider ${choice.name} threw; the token was not verified`,
        { error },
      );
      reason = "unavailable";
      unavailable = true;
    }
    const now = this.options.now();
    if (unavailable) {
      if (choice.breaker.failed(now, (code ?? reason)?.slice(0, 64))) {
        const settings = this.options.providers.breaker;
        this.options.warn(
          choice.name,
          `@bunnery/security: the CAPTCHA provider ${choice.name} could not answer ${settings?.failures ?? 0} times in a row; it is treated as down for ${Math.round((settings?.cooldownMs ?? 0) / 1000)}s, and the rules' onUnavailable answers for it`,
        );
      }
      this.#signal(facts, CAPTCHA_UNAVAILABLE_EVENT, choice, reason, score);
      const misconfigured = reason === "misconfigured";
      if (misconfigured) this.#misconfigured(choice, now);
      return this.#unavailable(
        compiled,
        rule,
        choice,
        facts,
        request,
        misconfigured,
        score,
      );
    }
    choice.breaker.answered();
    if (reason !== undefined) {
      this.#signal(facts, CAPTCHA_FAILED_EVENT, choice, reason, score);
      return this.#refusal(compiled, rule, facts, request, {
        outcome: "failed",
        reason,
        choice,
        score,
        offer: this.#up(rule, now),
      });
    }
    if (
      rule.escalateTo !== undefined &&
      choice !== rule.escalateTo &&
      choice.provider.answers.score &&
      score !== undefined &&
      score < rule.escalateBelow
    ) {
      this.#signal(facts, CAPTCHA_ESCALATED_EVENT, choice, "score", score);
      return this.#refusal(compiled, rule, facts, request, {
        outcome: "escalated",
        reason: "score",
        choice,
        score,
        offer: [rule.escalateTo],
      });
    }
    this.#signal(facts, CAPTCHA_PASSED_EVENT, choice, undefined, score);
    return this.#result(
      rule,
      choice,
      "passed",
      undefined,
      score,
      undefined,
      rule.rememberMs > 0
        ? this.#rememberCookie(rule, facts, request)
        : undefined,
    );
  }

  /** Logs a provider that refused our own request, at most once a minute each. */
  #misconfigured(choice: Choice, now: number): void {
    const last = this.#misconfiguredAt.get(choice.name);
    if (last !== undefined && now - last < MISCONFIGURED_LOG_INTERVAL) return;
    this.#misconfiguredAt.set(choice.name, now);
    this.options.logger.error(
      `@bunnery/security: the CAPTCHA provider ${choice.name} refused our own request (a wrong secret or key?); its tokens cannot be verified, and requests that need one are refused`,
    );
  }

  /**
   * What the rule's `onUnavailable` makes of an outage of `choice`: a
   * `503`, the request let through unverified, or a request for the
   * fallback's token. A misconfiguration is always refused.
   */
  #unavailable(
    compiled: CompiledCaptcha,
    rule: CompiledRule,
    choice: Choice,
    facts: RequestFacts,
    request: Request,
    misconfigured: boolean,
    score?: number,
  ): CaptchaCheck | Promise<CaptchaCheck> {
    if (!misconfigured && rule.onUnavailable === "open") {
      return this.#result(rule, choice, "unverified", "unavailable", score);
    }
    if (
      !misconfigured &&
      rule.fallback !== undefined &&
      choice !== rule.fallback
    ) {
      return this.#refusal(compiled, rule, facts, request, {
        outcome: "unavailable",
        reason: "unavailable",
        choice,
        score,
        offer: [rule.fallback],
        code: "captcha_required",
      });
    }
    return this.#refusal(compiled, rule, facts, request, {
      outcome: "unavailable",
      reason: misconfigured ? "misconfigured" : "unavailable",
      choice,
      score,
      offer: rule.choices,
    });
  }

  /** The refusal for an outcome, or the outcome alone in dry run. */
  #refusal(
    compiled: CompiledCaptcha,
    rule: CompiledRule,
    facts: RequestFacts,
    request: Request,
    refusal: {
      readonly outcome: "required" | "failed" | "unavailable" | "escalated";
      readonly reason: CaptchaFailure;
      readonly choice: Choice;
      readonly score?: number | undefined;
      readonly offer: readonly Choice[];
      readonly code?: CaptchaProblemCode;
    },
  ): CaptchaCheck | Promise<CaptchaCheck> {
    const { outcome, reason, choice, score } = refusal;
    if (rule.dryRun) {
      return this.#result(rule, choice, outcome, reason, score);
    }
    const code: CaptchaProblemCode =
      refusal.code ??
      (outcome === "failed"
        ? "captcha_failed"
        : outcome === "unavailable"
          ? "captcha_unavailable"
          : "captcha_required");
    const status = code === "captcha_unavailable" ? 503 : 403;
    const offer = refusal.offer.length > 0 ? refusal.offer : rule.choices;
    const build = (data: readonly IssuedData[]): CaptchaCheck =>
      this.#result(rule, choice, outcome, reason, score, {
        type: "about:blank",
        title: status === 503 ? "Service Unavailable" : "Forbidden",
        status,
        code,
        captcha: {
          providers: offer.map((c, i) => ({
            provider: c.name,
            field: c.field,
            ...(c.action === undefined ? {} : { action: c.action }),
            data: data[i] ?? null,
          })),
          ...(compiled.header === undefined ? {} : { header: compiled.header }),
        },
      });
    const context = contextOf(request, facts);
    const issued = offer.map((c) => this.#issue(c, context));
    return noneThenable(issued)
      ? build(issued)
      : Promise.all(issued).then(build);
  }

  /** What a refusal tells the client of `choice`: its descriptor's data, or `null` when it could not be issued. */
  #issue(
    choice: Choice,
    context: ChallengeContext,
  ): IssuedData | Promise<IssuedData> {
    let descriptor: ChallengeDescriptor | Promise<ChallengeDescriptor>;
    try {
      descriptor = choice.provider.issue(context);
    } catch (error) {
      this.#issueFailed(choice, readError(error));
      return null;
    }
    if (isThenable(descriptor)) {
      return Promise.resolve(descriptor).then(
        (d) => d.data ?? null,
        (error: unknown) => {
          this.#issueFailed(choice, readError(error));
          return null;
        },
      );
    }
    return descriptor.data ?? null;
  }

  /** Logs a provider whose `issue()` failed. */
  #issueFailed(choice: Choice, error: Error): void {
    this.options.logger.error(
      `@bunnery/security: the CAPTCHA provider ${choice.name} could not issue a challenge; the refusal names it without one`,
      { error },
    );
  }

  /** One {@link CaptchaCheck}. */
  #result(
    rule: CompiledRule,
    choice: Choice,
    outcome: CaptchaOutcome,
    reason?: CaptchaFailure,
    score?: number,
    problem?: CaptchaProblem,
    cookie?: string,
  ): CaptchaCheck {
    return {
      outcome,
      rule: rule.id,
      provider: choice.name,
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
