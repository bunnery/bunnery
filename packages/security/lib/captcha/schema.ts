/**
 * Validation of the policy's `captcha` section: every problem, with its
 * path. What needs the providers (a rule naming one the code did not
 * register, `minScore` on a provider with no score) is checked when the
 * engine takes the policy, in `./gate.ts`.
 */
import { toDurationMs } from "@bunnery/common";
import type { Duration } from "@bunnery/common";
import { validateRuleCondition } from "../rules/schema";
import type { RuleIssue } from "../rules/schema";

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
  "remember",
  "mode",
  "locked",
];

/** Whether `value` is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A short description of a value, for messages. */
function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "string") return JSON.stringify(value.slice(0, 40));
  if (typeof value === "object") return "an object";
  return `${typeof value} ${String(value as string | number | boolean | bigint | symbol | undefined)}`;
}

/** Reports keys outside `known`; `$`-keys are comments. */
function unknownKeys(
  issues: RuleIssue[],
  path: readonly (string | number)[],
  value: Record<string, unknown>,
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
): void {
  const add = (key: string, message: string) =>
    issues.push({ path: [...path, key], message });
  if (!isRecord(value)) {
    issues.push({
      path,
      message: `must be a rule object; got ${describe(value)}`,
    });
    return;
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
  if (Array.isArray(value.provider)) {
    const names: unknown[] = value.provider;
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
  if (value.require !== undefined && value.require !== "always") {
    add("require", `must be "always"; got ${describe(value.require)}`);
  }
  if (value.remember !== undefined) {
    if (typeof value.remember === "number") {
      add(
        "remember",
        `a bare number is ambiguous (milliseconds or seconds?); write the unit: "${value.remember}s"`,
      );
    } else {
      try {
        const ms = toDurationMs(value.remember as Duration, "remember");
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
    !["enforce", "dryRun", "off"].includes(value.mode as string)
  ) {
    add("mode", `must be enforce, dryRun or off; got ${describe(value.mode)}`);
  }
  if (value.locked !== undefined && typeof value.locked !== "boolean") {
    add("locked", `must be true or false; got ${describe(value.locked)}`);
  }
}

/** Checks the `token` settings. */
function checkToken(issues: RuleIssue[], value: unknown): void {
  const root = ["captcha", "token"];
  if (!isRecord(value)) {
    issues.push({
      path: root,
      message: `must be an object; got ${describe(value)}`,
    });
    return;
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
    if (!Array.isArray(value.rules)) {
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
      value.rules.forEach((rule: unknown, i: number) =>
        checkRule(issues, [...root, "rules", i], rule, ids, i),
      );
    }
  }
  if (value.token !== undefined) checkToken(issues, value.token);
  return issues;
}
