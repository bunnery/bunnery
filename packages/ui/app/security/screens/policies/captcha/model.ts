/**
 * The policy's `captcha` section as the CAPTCHA tab edits it: a rule's form
 * and back, the checks the policy's own validation makes (so the tab never
 * applies what a save would refuse), the checks against what the services
 * report of each provider (a service refuses a rule asking a provider for
 * a score or an action its answers lack), and the list operations. Each
 * problem is a message key of the tab's catalogue, with its arguments.
 */
import type { ConditionNode } from "../../rules/conditionModel";
import type { ReportedProvider } from "../../../captcha/reported";
import type { EffectiveView, JsonObject, PolicyJson } from "../paths";
import type { MessageArgsParam, PlainKeys } from "@bunnery/i18n/lib/core/types";
import type { CAPTCHA_TEXT, CaptchaTextKey } from "./text";
import {
  conditionJson,
  newMatch,
  parseCondition,
} from "../../rules/conditionModel";
import { parseDuration } from "../../../session/duration";

/** A rule as the policy holds it. */
export type CaptchaRuleJson = Readonly<JsonObject>;

/** `value` when it is a JSON object, else `undefined`. */
function objectOrUndefined(
  value: PolicyJson | undefined,
): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : undefined;
}

/** A rule id, a provider's or a profile's name (the policy's rule). */
export const NAME_RE = /^[a-z0-9][\w.-]{0,63}$/i;
/** An action: what reCAPTCHA v3 takes. */
const ACTION_RE = /^[\w/]{1,100}$/;
/** A header name, lower case. */
const HEADER_RE = /^[a-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
/** A JSON field's name. */
const FIELD_RE = /^[\w.-]{1,64}$/;
/** How many providers a rule lists, alternatives included. */
export const MAX_PROVIDERS = 5;
/** The shortest and longest duration a rule takes, ms. */
const DURATION_MS = { min: 1000, max: 30 * 86_400_000 } as const;

/** When a rule asks. */
export type RequireKind = "always" | "afterFailures" | "onRisk" | "onChallenge";
/** Who failures count against. */
export type ByKind = "address" | "username" | "both";
/** What an outage does. */
export type OutageKind = "closed" | "open" | "fallback";
/** A rule's mode. */
export type ModeKind = "enforce" | "dryRun" | "off";

/** A rule's form: every field as typed. */
export interface CaptchaRuleForm {
  /** Its id. */
  readonly id: string;
  /** The route profile, or empty. */
  readonly profile: string;
  /** Whether it matches a condition. */
  readonly useWhen: boolean;
  /** The condition. */
  readonly when: ConditionNode;
  /** Its own provider. */
  readonly provider: string;
  /** The alternatives, separated by commas. */
  readonly alternatives: string;
  /** The action, or empty. */
  readonly action: string;
  /** The lowest passing score, or empty. */
  readonly minScore: string;
  /** Whether a middling score is escalated. */
  readonly escalate: boolean;
  /** The escalation's threshold. */
  readonly escalateBelow: string;
  /** The escalation's provider. */
  readonly escalateTo: string;
  /** When it asks. */
  readonly require: RequireKind;
  /** With `afterFailures`: the failures. */
  readonly afterFailures: string;
  /** With `afterFailures`: the window. */
  readonly window: string;
  /** With `afterFailures`: who they count against. */
  readonly by: ByKind;
  /** With `afterFailures`: how long it then asks. */
  readonly forDuration: string;
  /** With `onRisk`: the risk. */
  readonly riskAt: string;
  /** What an outage does. */
  readonly onUnavailable: OutageKind;
  /** With `fallback`: the provider. */
  readonly fallback: string;
  /** How long a pass is remembered, or empty. */
  readonly remember: string;
  /** Its mode. */
  readonly mode: ModeKind;
  /** Whether the scopes below may not change it. */
  readonly locked: boolean;
}

/** The fields a problem is shown on. */
export type CaptchaField =
  | "id"
  | "covers"
  | "profile"
  | "when"
  | "provider"
  | "alternatives"
  | "action"
  | "minScore"
  | "escalateBelow"
  | "escalateTo"
  | "afterFailures"
  | "window"
  | "forDuration"
  | "riskAt"
  | "fallback"
  | "remember";

/** The tab's messages. */
type CaptchaMessages = (typeof CAPTCHA_TEXT)["messages"];

/** A key a problem may name: a message of the tab's without tags. */
export type CaptchaProblemKey = CaptchaTextKey & PlainKeys<CaptchaMessages>;

/** A problem naming `K`: its message's key, and the arguments that message names. */
export interface CaptchaProblemOf<K extends CaptchaProblemKey> {
  /** The message's key in the tab's catalogue. */
  readonly key: K;
  /** Its arguments: none, or the one object its message names. */
  readonly args: MessageArgsParam<CaptchaMessages[K]>;
}

/** Every problem, by its key: what ties a key to its arguments. */
export type CaptchaProblemMap = {
  [K in CaptchaProblemKey]: CaptchaProblemOf<K>;
};

/** A problem: its message and the message's arguments. */
export type CaptchaProblem = CaptchaProblemMap[CaptchaProblemKey];

/** A problem naming `key`, with the arguments its message names. */
function problem<K extends CaptchaProblemKey>(
  key: K,
  ...args: MessageArgsParam<CaptchaMessages[K]>
): CaptchaProblemOf<K> {
  return { key, args };
}

/** The problems of a form, by field. */
export type CaptchaProblems = Partial<Record<CaptchaField, CaptchaProblem>>;

/** A new rule's form. */
export function newCaptchaRule(): CaptchaRuleForm {
  return {
    id: "",
    profile: "",
    useWhen: true,
    when: newMatch(),
    provider: "",
    alternatives: "",
    action: "",
    minScore: "",
    escalate: false,
    escalateBelow: "",
    escalateTo: "",
    require: "always",
    afterFailures: "3",
    window: "15m",
    by: "address",
    forDuration: "15m",
    riskAt: "",
    onUnavailable: "closed",
    fallback: "",
    remember: "",
    mode: "enforce",
    locked: false,
  };
}

/** A value as text: a string or a number as written, anything else empty. */
export function plainText(value: PolicyJson | undefined): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

/** A duration as the form shows it: a string as written, an object in seconds. */
export function durationText(value: PolicyJson | undefined): string {
  if (typeof value === "string") return value;
  if (value === null || typeof value !== "object") return "";
  const units: Record<string, number> = {
    ms: 1,
    seconds: 1000,
    minutes: 60_000,
    hours: 3_600_000,
    days: 86_400_000,
    weeks: 604_800_000,
  };
  let ms = 0;
  for (const [key, amount] of Object.entries(value)) {
    if (typeof amount === "number") ms += amount * (units[key] ?? 0);
  }
  return ms > 0 ? `${Math.round(ms / 1000)}s` : "";
}

/** A number as the form shows it. */
const numberText = (value: PolicyJson | undefined): string =>
  typeof value === "number" ? String(value) : "";

/** A rule's providers, its own first. */
export function providersOf(rule: CaptchaRuleJson): string[] {
  const provider = rule.provider;
  if (Array.isArray(provider))
    return provider.filter((p): p is string => typeof p === "string");
  return typeof provider === "string" ? [provider] : [];
}

/** A rule's form. */
export function captchaForm(rule: CaptchaRuleJson): CaptchaRuleForm {
  const base = newCaptchaRule();
  const providers = providersOf(rule);
  const require = rule.require;
  const failures = objectOrUndefined(require);
  const by = failures?.by;
  const onUnavailable = rule.onUnavailable;
  const escalate = objectOrUndefined(rule.escalate);
  return {
    ...base,
    id: typeof rule.id === "string" ? rule.id : "",
    profile: typeof rule.profile === "string" ? rule.profile : "",
    useWhen: rule.when !== undefined,
    when: rule.when === undefined ? newMatch() : parseCondition(rule.when),
    provider: providers[0] ?? "",
    alternatives: providers.slice(1).join(", "),
    action: typeof rule.action === "string" ? rule.action : "",
    minScore: numberText(rule.minScore),
    escalate: escalate !== undefined,
    escalateBelow: numberText(escalate?.below),
    escalateTo: typeof escalate?.to === "string" ? escalate.to : "",
    require:
      failures !== undefined
        ? "afterFailures"
        : require === "onRisk" || require === "onChallenge"
          ? require
          : "always",
    ...(failures === undefined
      ? {}
      : {
          afterFailures: numberText(failures.afterFailures),
          window: durationText(failures.window),
          forDuration: durationText(failures.for),
          by: Array.isArray(by)
            ? by.length > 1
              ? "both"
              : by[0] === "username"
                ? "username"
                : "address"
            : by === "username"
              ? "username"
              : "address",
        }),
    riskAt: numberText(rule.riskAt),
    onUnavailable:
      onUnavailable === "open"
        ? "open"
        : typeof onUnavailable === "object" && onUnavailable !== null
          ? "fallback"
          : "closed",
    fallback:
      typeof onUnavailable === "object" && onUnavailable !== null
        ? plainText(objectOrUndefined(onUnavailable)?.fallback)
        : "",
    remember: durationText(rule.remember),
    mode: rule.mode === "dryRun" || rule.mode === "off" ? rule.mode : "enforce",
    locked: rule.locked === true,
  };
}

/** A duration's problem, or none. */
function durationProblem(text: string): CaptchaProblem | undefined {
  const ms = parseDuration(text);
  return ms === null || ms < DURATION_MS.min || ms > DURATION_MS.max
    ? problem("errDuration")
    : undefined;
}

/** A number from `min` to `max` (`min` itself refused when `above`), or `undefined`. */
function numberIn(
  text: string,
  min: number,
  max: number,
  above = false,
): number | undefined {
  if (text.trim() === "") return undefined;
  const value = Number(text);
  if (!Number.isFinite(value) || value > max) return undefined;
  if (above ? value <= min : value < min) return undefined;
  return value;
}

/** What the form checks a rule against. */
export interface CaptchaContext {
  /** The other rules' ids in this scope. */
  readonly takenIds: readonly string[];
  /** The providers the services report; `undefined` when unknown (not read, or not allowed). */
  readonly reported: readonly ReportedProvider[] | undefined;
}

/**
 * The rule's JSON (keeping `base`'s fields the form does not show), or its
 * problems by field: the policy's own checks, and the reported providers'.
 */
export function captchaRuleJson(
  form: CaptchaRuleForm,
  context: CaptchaContext,
  base: CaptchaRuleJson = {},
): { rule: JsonObject } | { problems: CaptchaProblems } {
  const problems: CaptchaProblems = {};
  const id = form.id.trim();
  if (!NAME_RE.test(id)) problems.id = problem("errId");
  else if (context.takenIds.includes(id)) problems.id = problem("errIdTaken");
  const profile = form.profile.trim();
  if (profile === "" && !form.useWhen) problems.covers = problem("errCovers");
  if (profile !== "" && !NAME_RE.test(profile))
    problems.profile = problem("errProfile");
  let when: JsonObject | undefined;
  if (form.useWhen) {
    const converted = conditionJson(form.when);
    if ("error" in converted)
      problems.when = problem("errWhen", { problem: converted.error });
    else when = converted.json;
  }
  const provider = form.provider.trim();
  if (!NAME_RE.test(provider)) problems.provider = problem("errProviderName");
  const alternatives = form.alternatives
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const providers = [provider, ...alternatives];
  const badAlternative = alternatives.find((name) => !NAME_RE.test(name));
  const twice = providers.find((name, i) => providers.indexOf(name) !== i);
  if (badAlternative !== undefined)
    problems.alternatives = problem("errProviderName");
  else if (providers.length > MAX_PROVIDERS)
    problems.alternatives = problem("errAlternativesMany");
  else if (twice !== undefined && twice !== "")
    problems.alternatives = problem("errAlternativesTwice", {
      provider: twice,
    });
  const known = (name: string) =>
    context.reported?.find((p) => p.provider === name);
  const unknown = (name: string): CaptchaProblem | undefined =>
    context.reported !== undefined &&
    context.reported.length > 0 &&
    NAME_RE.test(name) &&
    known(name) === undefined
      ? problem("errProviderUnknown", { provider: name })
      : undefined;
  if (problems.provider === undefined) {
    const missing = unknown(provider);
    if (missing !== undefined) problems.provider = missing;
  }
  if (problems.alternatives === undefined) {
    for (const name of alternatives) {
      const missing = unknown(name);
      if (missing !== undefined) {
        problems.alternatives = missing;
        break;
      }
    }
  }
  const first = known(provider);
  const action = form.action.trim();
  if (action !== "") {
    if (!ACTION_RE.test(action)) problems.action = problem("errAction");
    else if (first !== undefined && !first.action)
      problems.action = problem("errActionUnsupported", { provider });
  }
  const minScore = numberIn(form.minScore, 0, 1);
  if (form.minScore.trim() !== "") {
    if (minScore === undefined) problems.minScore = problem("errScore");
    else if (first !== undefined && !first.score)
      problems.minScore = problem("errScoreUnsupported", { provider });
  }
  let escalate: { below: number; to: string } | undefined;
  if (form.escalate) {
    const below = numberIn(form.escalateBelow, 0, 1, true);
    const to = form.escalateTo.trim();
    if (below === undefined)
      problems.escalateBelow = problem("errEscalateBelow");
    else if (minScore !== undefined && below <= minScore)
      problems.escalateBelow = problem("errEscalateAboveMin", {
        min: String(minScore),
      });
    else if (first !== undefined && !first.score)
      problems.escalateBelow = problem("errScoreUnsupported", { provider });
    if (!NAME_RE.test(to)) problems.escalateTo = problem("errProviderName");
    else {
      const missing = unknown(to);
      if (missing !== undefined) problems.escalateTo = missing;
    }
    if (below !== undefined) escalate = { below, to };
  }
  let require: PolicyJson | undefined;
  if (form.require === "afterFailures") {
    const failures = Number(form.afterFailures);
    if (
      !Number.isInteger(failures) ||
      failures < 1 ||
      failures > 1000 ||
      form.afterFailures.trim() === ""
    )
      problems.afterFailures = problem("errFailures");
    const windowProblem = durationProblem(form.window);
    if (windowProblem !== undefined) problems.window = windowProblem;
    const forProblem = durationProblem(form.forDuration);
    if (forProblem !== undefined) problems.forDuration = forProblem;
    require = {
      afterFailures: failures,
      window: form.window.trim(),
      by:
        form.by === "both"
          ? ["username", "address"]
          : form.by === "username"
            ? "username"
            : "address",
      for: form.forDuration.trim(),
    };
  } else if (form.require !== "always") {
    require = form.require;
  }
  let riskAt: number | undefined;
  if (form.require === "onRisk") {
    riskAt = numberIn(form.riskAt, 0, 1000, true);
    if (riskAt === undefined) problems.riskAt = problem("errRiskAt");
  }
  let onUnavailable: PolicyJson | undefined;
  if (form.onUnavailable === "fallback") {
    const fallback = form.fallback.trim();
    if (!NAME_RE.test(fallback)) problems.fallback = problem("errProviderName");
    else {
      const missing = unknown(fallback);
      if (missing !== undefined) problems.fallback = missing;
    }
    onUnavailable = { fallback };
  } else if (form.onUnavailable === "open") {
    onUnavailable = "open";
  }
  const remember = form.remember.trim();
  if (remember !== "") {
    const problem = durationProblem(remember);
    if (problem !== undefined) problems.remember = problem;
  }
  if (Object.keys(problems).length > 0) return { problems };
  const {
    id: _id,
    when: _when,
    profile: _profile,
    provider: _provider,
    action: _action,
    minScore: _minScore,
    escalate: _escalate,
    require: _require,
    riskAt: _riskAt,
    onUnavailable: _onUnavailable,
    remember: _remember,
    mode: _mode,
    locked: _locked,
    ...kept
  } = base;
  return {
    rule: {
      ...kept,
      id,
      ...(when === undefined ? {} : { when }),
      ...(profile === "" ? {} : { profile }),
      provider: alternatives.length === 0 ? provider : providers,
      ...(action === "" ? {} : { action }),
      ...(minScore === undefined ? {} : { minScore }),
      ...(escalate === undefined ? {} : { escalate }),
      ...(require === undefined ? {} : { require }),
      ...(riskAt === undefined ? {} : { riskAt }),
      ...(onUnavailable === undefined ? {} : { onUnavailable }),
      ...(remember === "" ? {} : { remember }),
      ...(form.mode === "enforce" ? {} : { mode: form.mode }),
      ...(form.locked ? { locked: true } : {}),
    },
  };
}

/** The token settings' form. */
export interface CaptchaTokenForm {
  /** The header, or empty for the default. */
  readonly header: string;
  /** Whether no header is read. */
  readonly headerOff: boolean;
  /** Whether the provider's field is read. */
  readonly field: boolean;
  /** The JSON field, or empty for the default. */
  readonly jsonField: string;
  /** Whether no JSON field is read. */
  readonly jsonOff: boolean;
}

/** The token settings' form, from the section. */
export function tokenForm(section: JsonObject | undefined): CaptchaTokenForm {
  const token = objectOrUndefined(section?.token) ?? {};
  return {
    header: typeof token.header === "string" ? token.header : "",
    headerOff: token.header === false,
    field: token.field !== false,
    jsonField: typeof token.jsonField === "string" ? token.jsonField : "",
    jsonOff: token.jsonField === false,
  };
}

/** The token settings' problems, by field. */
export function tokenProblems(
  form: CaptchaTokenForm,
): Partial<Record<"header" | "jsonField", CaptchaProblem>> {
  const out: Partial<Record<"header" | "jsonField", CaptchaProblem>> = {};
  if (!form.headerOff && form.header !== "" && !HEADER_RE.test(form.header))
    out.header = problem("errHeader");
  if (!form.jsonOff && form.jsonField !== "" && !FIELD_RE.test(form.jsonField))
    out.jsonField = problem("errJsonField");
  return out;
}

/** The section's `token`, or `undefined` when every setting is the default. */
export function tokenJson(form: CaptchaTokenForm): JsonObject | undefined {
  const out: JsonObject = {};
  if (form.headerOff) out.header = false;
  else if (form.header !== "") out.header = form.header;
  if (!form.field) out.field = false;
  if (form.jsonOff) out.jsonField = false;
  else if (form.jsonField !== "") out.jsonField = form.jsonField;
  return Object.keys(out).length === 0 ? undefined : out;
}

/** The scope's own rules. */
export function captchaRulesOf(policy: JsonObject): CaptchaRuleJson[] {
  const rules = objectOrUndefined(policy.captcha)?.rules;
  return Array.isArray(rules)
    ? rules.filter(
        (rule): rule is CaptchaRuleJson =>
          typeof rule === "object" && rule !== null && !Array.isArray(rule),
      )
    : [];
}

/** The section with `rules` and `token` set; `undefined` when both are empty. */
export function withCaptcha(
  section: JsonObject | undefined,
  rules: readonly CaptchaRuleJson[],
  token: JsonObject | undefined,
): JsonObject | undefined {
  const { rules: _rules, token: _token, ...rest } = section ?? {};
  const out: JsonObject = { ...rest };
  if (rules.length > 0) out.rules = [...rules];
  if (token !== undefined) out.token = token;
  return Object.keys(out).length === 0 ? undefined : out;
}

/** `rules` with the one at `index` replaced (or `rule` appended for `null`). */
export function putCaptchaRule(
  rules: readonly CaptchaRuleJson[],
  index: number | null,
  rule: CaptchaRuleJson,
): CaptchaRuleJson[] {
  if (index === null) return [...rules, rule];
  return rules.map((old, i) => (i === index ? rule : old));
}

/** `rules` with the one at `index` moved by `by` (`-1` up, `1` down). */
export function moveCaptchaRule(
  rules: readonly CaptchaRuleJson[],
  index: number,
  by: -1 | 1,
): CaptchaRuleJson[] {
  const to = index + by;
  if (to < 0 || to >= rules.length) return [...rules];
  const out = [...rules];
  [out[index], out[to]] = [out[to]!, out[index]!];
  return out;
}

/** A rule inherited from a scope above. */
export interface InheritedCaptchaRule {
  /** The rule. */
  readonly rule: CaptchaRuleJson;
  /** The scope it comes from. */
  readonly origin: string;
  /** Whether the scopes below may not change it. */
  readonly locked: boolean;
}

/** The published effective rules that come from the scopes above `scope`. */
export function inheritedCaptchaRules(
  effective: EffectiveView | undefined,
  scope: string,
): InheritedCaptchaRule[] {
  if (effective === undefined) return [];
  const out: InheritedCaptchaRule[] = [];
  for (const rule of captchaRulesOf(effective.policy)) {
    const path = `captcha.rules[id=${plainText(rule.id)}]`;
    const origin = effective.origins[path];
    if (origin === undefined || origin === scope) continue;
    out.push({
      rule,
      origin,
      locked: effective.locked[path] !== undefined || rule.locked === true,
    });
  }
  return out;
}

/** A rule's condition in a line, at most 80 characters. */
export function whenLine(rule: CaptchaRuleJson): string | undefined {
  if (rule.when === undefined) return undefined;
  const text = JSON.stringify(rule.when);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}
