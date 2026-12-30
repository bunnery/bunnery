/**
 * Validation of the policy's `captcha` section: every problem, with its
 * path. What needs the providers (a rule naming one the code did not
 * register, `minScore` on a provider with no score) is checked when the
 * engine takes the policy, in `./gate.ts`.
 */
import { isArray, toDurationMs } from "@bunnery/common";
import { validateRuleCondition } from "../rules/schema";
import type { RuleIssue } from "../rules/schema";
import { isOneOf, isRecord } from "../policy/unchecked";
import type { Unchecked } from "../policy/unchecked";
import type { CaptchaRulePolicy, CaptchaTokenPolicy } from "./types";

/** The most rules the section holds. */
export const MAX_CAPTCHA_RULES = 100;

/** A rule id. */
const RULE_ID_RE = /^[a-z0-9][\w.-]{0,63}$/i;
/** A provider's name, a profile's name. */
const NAME_RE = /^[a-z0-9][\w.-]{0,63}$/i;
/** An action: what reCAPTCHA v3 takes (letters, digits, `/` and `_`). */
const ACTION_RE = /^[\w/]{1,100}$/;
/** A header name. */
const HEADER_RE = /^[a-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
/** A JSON field's name. */
const FIELD_RE = /^[\w.-]{1,64}$/;

/** How many alternative providers a rule may list. */
const MAX_ALTERNATIVES = 5;

/** The keys of a rule. */
const RULE_KEYS = [
  "id",
  "when",
  "profile",
  "provider",
  "action",
  "minScore",
  "onUnavailable",
  "escalate",
  "require",
  "riskAt",
  "remember",
  "mode",
  "locked",
];

/** A short description of a value, for messages. */
function describe<TValue>(value: TValue): string {
  if (value === null) return "null";
  if (isArray(value)) return "an array";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value.slice(0, 40));
    case "object":
      return "an object";
    case "number":
    case "boolean":
    case "bigint":
      return `${typeof value} ${String(value)}`;
    case "symbol":
      return `symbol ${value.toString()}`;
    case "undefined":
      return "undefined undefined";
    default:
      return `${typeof value} ${String(value)}`;
  }
}

/** Reports keys outside `known`; `$`-keys are comments. */
function unknownKeys(
  issues: RuleIssue[],
  path: readonly (string | number)[],
  value: object,
  known: readonly string[],
): void {
  for (const key of Object.keys(value)) {
    if (!key.startsWith("$") && !known.includes(key)) {
      issues.push({
        path: [...path, key],
        message: `unknown key (known: ${known.join(", ")})`,
      });
    }
  }
}

/** Checks one rule. */
function checkRule(
  issues: RuleIssue[],
  path: readonly (string | number)[],
  value: unknown,
  ids: Map<string, number>,
  index: number,
): value is CaptchaRulePolicy {
  const mark = issues.length;
  const add = (key: string, message: string) =>
    issues.push({ path: [...path, key], message });
  if (!isRecord(value)) {
    issues.push({
      path,
      message: `must be a rule object; got ${describe(value)}`,
    });
    return issues.length === mark;
  }
  unknownKeys(issues, path, value, RULE_KEYS);
  const id = value.id;
  if (typeof id !== "string" || !RULE_ID_RE.test(id)) {
    add(
      "id",
      `must be an id of 1 to 64 letters, digits, "_", "." and "-", starting with a letter or digit; got ${describe(id)}`,
    );
  } else if (ids.has(id)) {
    add(
      "id",
      `duplicates the id of captcha.rules[${ids.get(id)}]: ${JSON.stringify(id)}`,
    );
  } else {
    ids.set(id, index);
  }
  if (value.when === undefined && value.profile === undefined) {
    issues.push({
      path,
      message:
        "needs when or profile, or both: a rule with neither would ask every request for a CAPTCHA",
    });
  }
  if (value.when !== undefined) {
    issues.push(...validateRuleCondition([...path, "when"], value.when));
  }
  if (
    value.profile !== undefined &&
    (typeof value.profile !== "string" || !NAME_RE.test(value.profile))
  ) {
    add(
      "profile",
      `must be a profile's name (1 to 64 letters, digits, "_", "." and "-"); got ${describe(value.profile)}`,
    );
  }
  const providerName = `must name a provider of captchaProviders() (1 to 64 letters, digits, "_", "." and "-")`;
  if (isArray(value.provider)) {
    const names = value.provider;
    if (names.length === 0 || names.length > MAX_ALTERNATIVES) {
      add(
        "provider",
        `must list 1 to ${MAX_ALTERNATIVES} providers; got ${names.length}`,
      );
    }
    names.forEach((name, i) => {
      if (typeof name !== "string" || !NAME_RE.test(name)) {
        issues.push({
          path: [...path, "provider", i],
          message: `${providerName}; got ${describe(name)}`,
        });
      } else if (names.indexOf(name) !== i) {
        issues.push({
          path: [...path, "provider", i],
          message: `lists ${JSON.stringify(name)} twice`,
        });
      }
    });
  } else if (
    typeof value.provider !== "string" ||
    !NAME_RE.test(value.provider)
  ) {
    add(
      "provider",
      `${providerName}, or list them; got ${describe(value.provider)}`,
    );
  }
  const onUnavailable = value.onUnavailable;
  if (
    onUnavailable !== undefined &&
    onUnavailable !== "closed" &&
    onUnavailable !== "open"
  ) {
    if (!isRecord(onUnavailable)) {
      add(
        "onUnavailable",
        `must be "closed", "open" or { fallback: "<provider>" }; got ${describe(onUnavailable)}`,
      );
    } else {
      unknownKeys(issues, [...path, "onUnavailable"], onUnavailable, [
        "fallback",
      ]);
      const fallback = onUnavailable.fallback;
      if (typeof fallback !== "string" || !NAME_RE.test(fallback)) {
        issues.push({
          path: [...path, "onUnavailable", "fallback"],
          message: `${providerName}; got ${describe(fallback)}`,
        });
      }
    }
  }
  const escalate = value.escalate;
  if (escalate !== undefined) {
    if (!isRecord(escalate)) {
      add("escalate", `must be { below, to }; got ${describe(escalate)}`);
    } else {
      unknownKeys(issues, [...path, "escalate"], escalate, ["below", "to"]);
      const below = escalate.below;
      if (
        typeof below !== "number" ||
        !Number.isFinite(below) ||
        below <= 0 ||
        below > 1
      ) {
        issues.push({
          path: [...path, "escalate", "below"],
          message: `must be a number above 0, at most 1; got ${describe(below)}`,
        });
      } else if (
        typeof value.minScore === "number" &&
        below <= value.minScore
      ) {
        issues.push({
          path: [...path, "escalate", "below"],
          message: `must be above minScore (${value.minScore}), or no score would be escalated; got ${below}`,
        });
      }
      if (typeof escalate.to !== "string" || !NAME_RE.test(escalate.to)) {
        issues.push({
          path: [...path, "escalate", "to"],
          message: `${providerName}; got ${describe(escalate.to)}`,
        });
      }
    }
  }
  if (
    value.action !== undefined &&
    (typeof value.action !== "string" || !ACTION_RE.test(value.action))
  ) {
    add(
      "action",
      `must be 1 to 100 letters, digits, "/" and "_"; got ${describe(value.action)}`,
    );
  }
  const minScore = value.minScore;
  if (
    minScore !== undefined &&
    (typeof minScore !== "number" ||
      !Number.isFinite(minScore) ||
      minScore < 0 ||
      minScore > 1)
  ) {
    add("minScore", `must be a number from 0 to 1; got ${describe(minScore)}`);
  }
  checkRequire(issues, path, value);
  if (value.remember !== undefined) {
    if (typeof value.remember === "number") {
      add(
        "remember",
        `a bare number is ambiguous (milliseconds or seconds?); write the unit: "${value.remember}s"`,
      );
    } else {
      try {
        const remember = value.remember;
        if (
          typeof remember !== "string" &&
          (typeof remember !== "object" || remember === null)
        ) {
          throw new TypeError("not a duration");
        }
        const ms = toDurationMs(remember, "remember");
        if (ms < 1000 || ms > 30 * 86_400_000) {
          add("remember", "must be from a second to 30 days");
        }
      } catch {
        add(
          "remember",
          `must be a duration such as "10m" or { minutes: 10 }; got ${describe(value.remember)}`,
        );
      }
    }
  }
  if (
    value.mode !== undefined &&
    !isOneOf(value.mode, ["enforce", "dryRun", "off"])
  ) {
    add("mode", `must be enforce, dryRun or off; got ${describe(value.mode)}`);
  }
  if (value.locked !== undefined && typeof value.locked !== "boolean") {
    add("locked", `must be true or false; got ${describe(value.locked)}`);
  }
  return issues.length === mark;
}

/** A duration between a second and 30 days, or the problem with it. */
function checkDuration(value: unknown, what: string): string | undefined {
  if (typeof value === "number") {
    return `a bare number is ambiguous (milliseconds or seconds?); write the unit: "${value}s"`;
  }
  try {
    if (
      typeof value !== "string" &&
      (typeof value !== "object" || value === null)
    ) {
      throw new TypeError("not a duration");
    }
    const ms = toDurationMs(value, what);
    if (ms < 1000 || ms > 30 * 86_400_000) {
      return "must be from a second to 30 days";
    }
  } catch {
    return `must be a duration such as "15m" or { minutes: 15 }; got ${describe(value)}`;
  }
  return undefined;
}

/** Checks a rule's `require` and `riskAt`. */
function checkRequire(
  issues: RuleIssue[],
  path: readonly (string | number)[],
  value: Unchecked<"require" | "riskAt">,
): void {
  const require = value.require;
  const at = (...keys: (string | number)[]) => [...path, ...keys];
  if (isRecord(require)) {
    unknownKeys(issues, at("require"), require, [
      "afterFailures",
      "window",
      "by",
      "for",
    ]);
    const failures = require.afterFailures;
    if (
      typeof failures !== "number" ||
      !Number.isInteger(failures) ||
      failures < 1 ||
      failures > 1000
    ) {
      issues.push({
        path: at("require", "afterFailures"),
        message: `must be a whole number from 1 to 1000; got ${describe(failures)}`,
      });
    }
    for (const key of ["window", "for"] as const) {
      const problem =
        require[key] === undefined
          ? `is required: a duration such as "15m"`
          : checkDuration(require[key], key);
      if (problem !== undefined) {
        issues.push({ path: at("require", key), message: problem });
      }
    }
    const by = require.by;
    const keys = by === undefined ? [] : isArray(by) ? by : [by];
    if (isArray(by) && (by.length === 0 || by.length > 2)) {
      issues.push({
        path: at("require", "by"),
        message: `must list 1 or 2 keys; got ${by.length}`,
      });
    }
    keys.forEach((key, i) => {
      if (key !== "username" && key !== "address") {
        issues.push({
          path: isArray(by) ? at("require", "by", i) : at("require", "by"),
          message: `must be "username" or "address"; got ${describe(key)}`,
        });
      } else if (keys.indexOf(key) !== i) {
        issues.push({
          path: at("require", "by", i),
          message: `lists ${JSON.stringify(key)} twice`,
        });
      }
    });
  } else if (
    require !== undefined &&
    require !== "always" &&
    require !== "onRisk" &&
    require !== "onChallenge"
  ) {
    issues.push({
      path: at("require"),
      message: `must be "always", "onRisk", "onChallenge" or { afterFailures, window, by, for }; got ${describe(require)}`,
    });
  }
  const riskAt = value.riskAt;
  if (require === "onRisk") {
    if (
      typeof riskAt !== "number" ||
      !Number.isFinite(riskAt) ||
      riskAt <= 0 ||
      riskAt > 1000
    ) {
      issues.push({
        path: at("riskAt"),
        message: `is required with require "onRisk": a number above 0, at most 1000; got ${describe(riskAt)}`,
      });
    }
  } else if (riskAt !== undefined) {
    issues.push({
      path: at("riskAt"),
      message: 'is only for require "onRisk"',
    });
  }
}

/** Checks the `token` settings. */
function checkToken(
  issues: RuleIssue[],
  value: unknown,
): value is CaptchaTokenPolicy {
  const mark = issues.length;
  const root = ["captcha", "token"];
  if (!isRecord(value)) {
    issues.push({
      path: root,
      message: `must be an object; got ${describe(value)}`,
    });
    return issues.length === mark;
  }
  unknownKeys(issues, root, value, ["header", "field", "jsonField"]);
  const header = value.header;
  if (
    header !== undefined &&
    header !== false &&
    (typeof header !== "string" || !HEADER_RE.test(header))
  ) {
    issues.push({
      path: [...root, "header"],
      message: `must be a lower-case header name, or false; got ${describe(header)}`,
    });
  }
  if (value.field !== undefined && typeof value.field !== "boolean") {
    issues.push({
      path: [...root, "field"],
      message: `must be true or false; got ${describe(value.field)}`,
    });
  }
  const json = value.jsonField;
  if (
    json !== undefined &&
    json !== false &&
    (typeof json !== "string" || !FIELD_RE.test(json))
  ) {
    issues.push({
      path: [...root, "jsonField"],
      message: `must be a field name (letters, digits, "_", "." and "-"), or false; got ${describe(json)}`,
    });
  }
  return issues.length === mark;
}

/** Validates the policy's `captcha` section; `[]` when it is absent or sound. */
export function validateCaptcha(value: unknown): readonly RuleIssue[] {
  if (value === undefined) return [];
  const issues: RuleIssue[] = [];
  const root = ["captcha"];
  if (!isRecord(value)) {
    issues.push({
      path: root,
      message: `must be an object; got ${describe(value)}`,
    });
    return issues;
  }
  unknownKeys(issues, root, value, ["rules", "token"]);
  if (value.rules !== undefined) {
    if (!isArray(value.rules)) {
      issues.push({
        path: [...root, "rules"],
        message: `must be a list of rules; got ${describe(value.rules)}`,
      });
    } else {
      if (value.rules.length > MAX_CAPTCHA_RULES) {
        issues.push({
          path: [...root, "rules"],
          message: `holds ${value.rules.length} rules; at most ${MAX_CAPTCHA_RULES}`,
        });
      }
      const ids = new Map<string, number>();
      value.rules.forEach((rule, i) =>
        checkRule(issues, [...root, "rules", i], rule, ids, i),
      );
    }
  }
  if (value.token !== undefined) checkToken(issues, value.token);
  return issues;
}
