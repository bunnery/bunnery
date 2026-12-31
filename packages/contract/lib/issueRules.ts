/**
 * The machine rule of a validation issue: `keyword` and `params`, beside its
 * English `message`, so a client can word the issue in its own language.
 *
 * Read only on failure, from two places, in this order:
 *
 * 1. The issue itself, when it carries `keyword` (a short identifier) and
 *    `params` (a flat object of strings, numbers and booleans): what a
 *    `toStandardSchema()` function or a hand-written schema returns. The
 *    caller drops any of those params that repeats the received value.
 * 2. The vendor's own issue, for zod 4, valibot 1 and arktype 2, mapped to
 *    JSON Schema's validation keywords (`maxLength`, `minimum`, `pattern`,
 *    …). Only the schema's side is read (zod's `maximum`, valibot's
 *    `requirement`, arktype's `rule`), never the received value (valibot's
 *    `received`, arktype's `actual` and `data`). yup's issues name no rule.
 *
 * A rule the reader does not know leaves both members out.
 */
import type { StandardSchemaV1 } from "./standardSchema";

/** A param's value. */
type ParamValue = string | number | boolean;

/** A rule's values: flat strings, numbers and booleans. */
type RuleParams = Record<string, ParamValue>;

/** A validation issue's machine rule. */
export interface IssueRule {
  /** The rule that failed (`"maxLength"`). */
  readonly keyword: string;
  /** Its values (`{ limit: 64 }`); absent when it has none. */
  readonly params?: Readonly<RuleParams>;
  /** Whether the schema gave the rule itself, so its params must be compared with the received value. */
  readonly own?: true;
}

/** What the received value holds at an issue's path: facts only, never the value. */
export interface PathFacts {
  /** Whether nothing is there: the path leads along the value and ends at `undefined`. */
  readonly missing: boolean;
  /** Whether an array is there. */
  readonly array: boolean;
}

/** A keyword a schema may give: a short identifier. */
const KEYWORD = /^[a-z][\w.:-]{0,63}$/i;
/** A param's name: a short identifier. */
const PARAM_NAME = /^[a-z_]\w{0,63}$/i;

/** A primitive a rule's param may hold (a string of up to 256 characters, a finite number, a boolean, a safe bigint), or `undefined`. */
function readParam(value: unknown): ParamValue | undefined {
  switch (typeof value) {
    case "string":
      return value.length <= 256 ? value : undefined;
    case "number":
      return Number.isFinite(value) ? value : undefined;
    case "boolean":
      return value;
    case "bigint":
      return Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
    default:
      return undefined;
  }
}

/** `{ keyword, params: { [name]: value } }`, the params left out without a value. */
function rule(keyword: string, name?: string, value?: ParamValue): IssueRule {
  return name === undefined || value === undefined
    ? { keyword }
    : { keyword, params: { [name]: value } };
}

/** A primitive member of a vendor's issue ({@link readParam}), or `undefined`. */
function readPrimitive(
  issue: StandardSchemaV1.Issue,
  name: string,
): ParamValue | undefined {
  return name in issue ? readParam(Reflect.get(issue, name)) : undefined;
}

/** A text member of a vendor's issue, or `undefined`. */
function readText(
  issue: StandardSchemaV1.Issue,
  name: string,
): string | undefined {
  const value = readPrimitive(issue, name);
  return typeof value === "string" ? value : undefined;
}

/** A regular expression member's source: a `RegExp`'s, or zod's `"/…/flags"` text. */
function readPattern(
  issue: StandardSchemaV1.Issue,
  name: string,
): string | undefined {
  return name in issue ? readSource(Reflect.get(issue, name)) : undefined;
}

/** A `RegExp`'s source, or the text inside zod's `"/…/flags"`. */
function readSource(value: unknown): string | undefined {
  if (value instanceof RegExp) return value.source;
  if (typeof value !== "string") return undefined;
  return /^\/(.*)\/[a-z]*$/s.exec(value)?.[1] ?? value;
}

/** The one value of an issue's `values` (zod's literal), or `undefined` when it lists more or none. */
function readSoleValue(issue: StandardSchemaV1.Issue): ParamValue | undefined {
  const values = "values" in issue ? issue.values : undefined;
  return Array.isArray(values) && values.length === 1
    ? readParam(values[0])
    : undefined;
}

/** The rule a schema put on its issue itself, or `undefined` when it put none. */
function ownRule(issue: StandardSchemaV1.Issue): IssueRule | undefined {
  const keyword = readText(issue, "keyword");
  if (keyword === undefined || !KEYWORD.test(keyword)) return undefined;
  const given = "params" in issue ? issue.params : undefined;
  const params: RuleParams = {};
  let count = 0;
  if (typeof given === "object" && given !== null && !Array.isArray(given)) {
    for (const name of Object.keys(given)) {
      const value = readParam(Reflect.get(given, name));
      if (value === undefined || !PARAM_NAME.test(name)) continue;
      params[name] = value;
      if (++count === 16) break;
    }
  }
  return count === 0 ? { keyword, own: true } : { keyword, params, own: true };
}

/** zod 4's and valibot 1's type names, as JSON Schema's `type`. */
const TYPES: Readonly<Record<string, string>> = {
  string: "string",
  number: "number",
  boolean: "boolean",
  object: "object",
  array: "array",
  null: "null",
  int: "integer",
  bigint: "integer",
};

/** zod 4's and valibot 1's string formats JSON Schema names otherwise; the rest keep the vendor's name. */
const FORMATS: Readonly<Record<string, string>> = {
  url: "uri",
  datetime: "date-time",
  rfc_email: "email",
  iso_date: "date",
  iso_date_time: "date-time",
  iso_timestamp: "date-time",
  iso_time: "time",
};

/** valibot 1's string formats, named by {@link FORMATS}. */
const VALIBOT_FORMATS: ReadonlySet<string> = new Set([
  "email",
  "rfc_email",
  "url",
  "uuid",
  "ip",
  "ipv4",
  "ipv6",
  "iso_date",
  "iso_date_time",
  "iso_time",
  "iso_timestamp",
]);

/**
 * A bound, by the vendor's name for it (valibot's `type`, arktype's
 * `code`): the keyword, and the one for an array when it differs.
 */
const BOUNDS: Readonly<Record<string, readonly [string, string?]>> = {
  max_length: ["maxLength", "maxItems"],
  min_length: ["minLength", "minItems"],
  maxLength: ["maxLength", "maxItems"],
  minLength: ["minLength", "minItems"],
  max_value: ["maximum"],
  min_value: ["minimum"],
  lt_value: ["exclusiveMaximum"],
  gt_value: ["exclusiveMinimum"],
  multiple_of: ["multipleOf"],
  divisor: ["multipleOf"],
};

/** A bound by {@link BOUNDS}, its `limit` the schema's own value. */
function boundRule(
  name: string,
  facts: PathFacts,
  limit: ParamValue | undefined,
): IssueRule | undefined {
  const bound = BOUNDS[name];
  if (bound === undefined) return undefined;
  return rule((facts.array ? bound[1] : undefined) ?? bound[0], "limit", limit);
}

/** A zod 4 issue's rule, by its `code`. */
function zodRule(
  issue: StandardSchemaV1.Issue,
  code: string,
  facts: PathFacts,
): IssueRule | undefined {
  switch (code) {
    case "too_big":
    case "too_small": {
      const big = code === "too_big";
      const limit = readPrimitive(issue, big ? "maximum" : "minimum");
      const origin = readText(issue, "origin");
      if (origin === "string" || origin === "array" || origin === "set") {
        const kind = origin === "string" ? "Length" : "Items";
        return rule(`${big ? "max" : "min"}${kind}`, "limit", limit);
      }
      if (origin !== "number" && origin !== "int" && origin !== "bigint") {
        return undefined;
      }
      const exclusive = readPrimitive(issue, "inclusive") === false;
      const keyword = big
        ? exclusive
          ? "exclusiveMaximum"
          : "maximum"
        : exclusive
          ? "exclusiveMinimum"
          : "minimum";
      return rule(keyword, "limit", limit);
    }
    case "not_multiple_of":
      return rule("multipleOf", "limit", readPrimitive(issue, "divisor"));
    case "invalid_type": {
      if (facts.missing) return { keyword: "required" };
      const expected = readText(issue, "expected");
      return rule(
        "type",
        "type",
        expected === undefined ? undefined : TYPES[expected],
      );
    }
    case "invalid_format": {
      const format = readText(issue, "format");
      if (format === "regex") {
        return rule("pattern", "pattern", readPattern(issue, "pattern"));
      }
      return rule(
        "format",
        "format",
        format === undefined ? undefined : (FORMATS[format] ?? format),
      );
    }
    case "invalid_value": {
      const sole = readSoleValue(issue);
      return sole === undefined
        ? { keyword: "enum" }
        : rule("const", "value", sole);
    }
    case "unrecognized_keys":
      // The keys are the sender's, so none is named.
      return { keyword: "additionalProperties" };
    default:
      return undefined;
  }
}

/** A valibot 1 issue's rule, by its `kind` and `type`, with its `requirement`. */
function valibotRule(
  issue: StandardSchemaV1.Issue,
  kind: string,
  type: string,
  facts: PathFacts,
): IssueRule | undefined {
  if (kind === "schema") {
    if (facts.missing) return { keyword: "required" };
    if (type === "picklist" || type === "enum" || type === "union") {
      return { keyword: "enum" };
    }
    if (type === "literal") return { keyword: "const" };
    const named = TYPES[type];
    return named === undefined ? undefined : rule("type", "type", named);
  }
  if (kind !== "validation") return undefined;
  if (type === "non_empty") return boundRule("min_length", facts, 1);
  if (type === "integer") return rule("type", "type", "integer");
  if (type === "regex") {
    return rule("pattern", "pattern", readPattern(issue, "requirement"));
  }
  if (VALIBOT_FORMATS.has(type)) {
    return rule("format", "format", FORMATS[type] ?? type);
  }
  return boundRule(type, facts, readPrimitive(issue, "requirement"));
}

/** An arktype 2 issue's rule, by its `code`, with its `rule` and `exclusive`. */
function arktypeRule(
  issue: StandardSchemaV1.Issue,
  code: string,
  facts: PathFacts,
): IssueRule | undefined {
  const limit = readPrimitive(issue, "rule");
  const exclusive = readPrimitive(issue, "exclusive") === true;
  switch (code) {
    case "required":
      return { keyword: "required" };
    case "max":
      return rule(exclusive ? "exclusiveMaximum" : "maximum", "limit", limit);
    case "min":
      return rule(exclusive ? "exclusiveMinimum" : "minimum", "limit", limit);
    case "divisor":
      return limit === 1
        ? rule("type", "type", "integer")
        : boundRule(code, facts, limit);
    case "pattern":
      return rule("pattern", "pattern", readPattern(issue, "rule"));
    case "domain":
      return { keyword: "type" };
    case "unit":
      return { keyword: "const" };
    default:
      return boundRule(code, facts, limit);
  }
}

/**
 * The machine rule of a failed issue: the one it carries itself (marked
 * `own`), else the one its vendor names, else `undefined`. Run only on
 * failure.
 *
 * @param issue A Standard Schema issue.
 * @param facts What the received value holds at the issue's path: whether
 *   it is missing (`required`) and whether it is an array (`maxItems`).
 */
export function issueRule(
  issue: StandardSchemaV1.Issue,
  facts: PathFacts,
): IssueRule | undefined {
  const own = ownRule(issue);
  if (own !== undefined) return own;
  const kind = readText(issue, "kind");
  const type = readText(issue, "type");
  // valibot: `kind` and `type` strings.
  if (kind !== undefined && type !== undefined) {
    return valibotRule(issue, kind, type, facts);
  }
  const code = readText(issue, "code");
  if (code === undefined) return undefined;
  // arktype: an ArkError, marked by its ` arkKind`; zod: the rest.
  return " arkKind" in issue
    ? arktypeRule(issue, code, facts)
    : zodRule(issue, code, facts);
}
