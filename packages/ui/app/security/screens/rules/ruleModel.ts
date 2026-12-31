/**
 * A request rule as the editor holds it (layers.md L7) and back to the
 * policy's JSON: its id, action, mode, weight, refusal status and code, a
 * ban's length, crawlers, whether it is locked, and its condition. Fields
 * the editor does not show are kept from the rule read.
 */
import type { SecurityPolicy } from "../../api/routes.gen";
import type { ConditionNode } from "./conditionModel";
import { getText } from "../../../kit/i18n";
import { conditionJson, newMatch, parseCondition } from "./conditionModel";
import { RULE_MODEL_TEXT } from "./ruleEditorText";

/** A request rule as the policy holds it. */
export type PolicyRequestRule = NonNullable<
  NonNullable<SecurityPolicy["requestRules"]>["rules"]
>[number];

/** A rule as the policy holds it, read only. */
export type RuleJson = Readonly<PolicyRequestRule>;

/** The actions. */
export const RULE_ACTIONS = [
  "block",
  "challenge",
  "captcha",
  "ban",
  "drop",
  "log",
] as const;

/** The modes. */
export const RULE_MODES = ["enforce", "dryRun", "off"] as const;

/** What a rule does to a verified crawler: the default, held to it, or not. */
export const RULE_CRAWLERS = ["", "apply", "skip"] as const;

/** A rule's id: letters, digits, `_`, `.` and `-`, 1 to 64. */
export const RULE_ID = /^[\w.-]{1,64}$/;

/** The editor's fields, as typed. */
export interface RuleForm {
  /** Its id. */
  id: string;
  /** What a hit does. */
  action: (typeof RULE_ACTIONS)[number];
  /** Enforced, a dry run, or off. */
  mode: (typeof RULE_MODES)[number];
  /** The offence weight, 0 to 100; empty for the default. */
  weight: string;
  /** The refusal's status, 400 to 599; empty for 403. */
  status: string;
  /** The refusal's problem code; empty for the default. */
  code: string;
  /** A ban's length (`1h`, `30m`, `7d`); empty for the ladder's; `lifted` until lifted. */
  duration: string;
  /** A verified crawler held to it (`apply`) or not (`skip`); empty for the default. */
  crawlers: (typeof RULE_CRAWLERS)[number];
  /** Locked for the scopes below. */
  locked: boolean;
  /** The condition. */
  when: ConditionNode;
}

/** An empty rule: block a path by glob. */
export function newRule(): RuleForm {
  return {
    id: "",
    action: "block",
    mode: "dryRun",
    weight: "",
    status: "",
    code: "",
    duration: "",
    crawlers: "",
    locked: false,
    when: newMatch(),
  };
}

/** A string field, or empty. */
function text(value: string | number | object | null | undefined): string {
  return typeof value === "string"
    ? value
    : typeof value === "number"
      ? String(value)
      : "";
}

/** The editor's form for a rule read. */
export function ruleForm(rule: RuleJson): RuleForm {
  const action = RULE_ACTIONS.find((known) => known === rule.action) ?? "block";
  const mode = RULE_MODES.find((known) => known === rule.mode) ?? "enforce";
  return {
    id: text(rule.id),
    action,
    mode,
    weight: text(rule.weight),
    status: text(rule.status),
    code: text(rule.code),
    duration: rule.duration === null ? "lifted" : text(rule.duration),
    crawlers:
      rule.crawlers === "apply" || rule.crawlers === "skip"
        ? rule.crawlers
        : "",
    locked: rule.locked === true,
    when: parseCondition(rule.when),
  };
}

/** The rule's JSON (keeping `base`'s other fields), or the first reason it cannot be. */
export function ruleJson(
  form: RuleForm,
  base: RuleJson = {},
): { rule: PolicyRequestRule } | { error: string } {
  const id = form.id.trim();
  if (!RULE_ID.test(id)) return { error: getText(RULE_MODEL_TEXT)("badId") };
  const when = conditionJson(form.when);
  if ("error" in when) return when;
  const {
    weight: _w,
    status: _s,
    code: _c,
    duration: _d,
    crawlers: _cr,
    locked: _l,
    ...kept
  } = base;
  const out: PolicyRequestRule = {
    ...kept,
    id,
    when: when.json,
    action: form.action,
    mode: form.mode,
  };
  if (form.weight.trim() !== "") {
    const weight = Number(form.weight);
    if (!Number.isFinite(weight) || weight < 0 || weight > 100)
      return { error: getText(RULE_MODEL_TEXT)("badWeight") };
    out.weight = weight;
  }
  if (form.status.trim() !== "") {
    const status = Number(form.status);
    if (!Number.isInteger(status) || status < 400 || status > 599)
      return { error: getText(RULE_MODEL_TEXT)("badStatus") };
    out.status = status;
  }
  if (form.code.trim() !== "") out.code = form.code.trim();
  if (form.action === "ban") {
    if (form.duration === "lifted") out.duration = null;
    // Any duration @bunnery/common reads (`30m`, `1h30m`, `7d`): the control
    // plane checks it on save and says what it refused.
    else if (form.duration.trim() !== "") out.duration = form.duration.trim();
  }
  if (form.crawlers !== "") out.crawlers = form.crawlers;
  if (form.locked) out.locked = true;
  return { rule: out };
}

/** Whether `value` is a plain object. */
function isPlainObject(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Whether `value` is a request rule: an object whose known fields, when
 * present, have their types (the rest of it is JSON, as everything the
 * policy editor holds is).
 */
function isRule(value: unknown): value is PolicyRequestRule {
  if (!isPlainObject(value)) return false;
  return (
    (!("id" in value) ||
      value.id === undefined ||
      typeof value.id === "string") &&
    (!("when" in value) ||
      value.when === undefined ||
      isPlainObject(value.when)) &&
    (!("action" in value) ||
      value.action === undefined ||
      typeof value.action === "string") &&
    (!("weight" in value) ||
      value.weight === undefined ||
      typeof value.weight === "number") &&
    (!("mode" in value) ||
      value.mode === undefined ||
      RULE_MODES.some((known) => known === value.mode)) &&
    (!("status" in value) ||
      value.status === undefined ||
      typeof value.status === "number") &&
    (!("code" in value) ||
      value.code === undefined ||
      typeof value.code === "string") &&
    (!("duration" in value) ||
      value.duration === undefined ||
      value.duration === null ||
      typeof value.duration === "string" ||
      isPlainObject(value.duration)) &&
    (!("crawlers" in value) ||
      value.crawlers === undefined ||
      value.crawlers === "apply" ||
      value.crawlers === "skip") &&
    (!("locked" in value) ||
      value.locked === undefined ||
      typeof value.locked === "boolean")
  );
}

/**
 * The request rules of a policy held as plain JSON (the policy editor's
 * working copy): its `requestRules.rules`, without any item that is not a
 * rule.
 */
export function readRules(policy: unknown): RuleJson[] {
  if (!isPlainObject(policy) || !("requestRules" in policy)) return [];
  const section = policy.requestRules;
  if (!isPlainObject(section) || !("rules" in section)) return [];
  return Array.isArray(section.rules) ? section.rules.filter(isRule) : [];
}

/** A policy's own request rules. */
export function rulesOf(policy: SecurityPolicy): RuleJson[] {
  return policy.requestRules?.rules ?? [];
}

/** `policy` with its request rules replaced by `rules` (its other request-rule settings kept). */
export function withRules(
  policy: SecurityPolicy,
  rules: readonly RuleJson[],
): SecurityPolicy {
  return {
    ...policy,
    requestRules: { ...policy.requestRules, rules: [...rules] },
  };
}

/** `policy` with the rule `previousId` (or a new one when `null`) set to `rule`. */
export function putRule(
  policy: SecurityPolicy,
  previousId: string | null,
  rule: RuleJson,
):
  | { readonly ok: true; readonly policy: SecurityPolicy }
  | { readonly ok: false; readonly error: string } {
  const rules = rulesOf(policy);
  const clash = rules.some(
    (item) => item.id === rule.id && item.id !== previousId,
  );
  if (clash)
    return {
      ok: false,
      error: getText(RULE_MODEL_TEXT)("exists", { id: String(rule.id) }),
    };
  const at =
    previousId === null
      ? -1
      : rules.findIndex((item) => item.id === previousId);
  const next = [...rules];
  if (at === -1) next.push(rule);
  else next[at] = rule;
  return { ok: true, policy: withRules(policy, next) };
}

/** `policy` without the rule `id`. */
export function removeRule(policy: SecurityPolicy, id: string): SecurityPolicy {
  return withRules(
    policy,
    rulesOf(policy).filter((rule) => rule.id !== id),
  );
}
