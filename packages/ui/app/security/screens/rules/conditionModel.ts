/**
 * A request rule's condition as the matcher builder edits it (layers.md
 * L7): a tree of `all`, `any` and `not` over tests, each test one target
 * and one comparison, and back to the policy's JSON. A condition the
 * builder cannot show (a shape it does not know) is kept as JSON, edited
 * as text, and written back as it is. A `regex` is checked as it is typed
 * with the control plane's own check (`regexRefusal`, from the contract).
 */
import type { JsonObject } from "@bunnery/contract";
import type { JsonObject as PolicyObject, PolicyJson } from "../policies/paths";
import { parseJson } from "@bunnery/contract";
import { regexRefusal } from "@bunnery/security/control/contract";
import { oneOf } from "../../json";
import { isObject } from "../policies/paths";
import { getText } from "../../../kit/i18n/context";
import { CONDITIONS_TEXT } from "./matcherText";

/** A target and what kind of comparison it takes. */
export interface TargetSpec {
  /** Its name in the policy. */
  readonly id: string;
  /** Its name's message in {@link CONDITIONS_TEXT}. */
  readonly label: keyof typeof CONDITIONS_TEXT.messages;
  /**
   * `string` (the string comparisons), `named` (a string comparison of a
   * named header or query parameter), `cookie` (whether a named cookie is
   * sent), `number`, `cidr` (the client address in ranges), `asn`.
   */
  readonly kind: "string" | "named" | "cookie" | "number" | "cidr" | "asn";
  /** Read only once the route and the caller are known. */
  readonly routeStage?: boolean;
}

/** The targets (layers.md L7), early stage first. */
export const TARGETS: readonly TargetSpec[] = [
  { id: "method", label: "targetMethod", kind: "string" },
  { id: "path", label: "targetPath", kind: "string" },
  { id: "rawPath", label: "targetRawPath", kind: "string" },
  { id: "query", label: "targetQuery", kind: "string" },
  { id: "queryParam", label: "targetQueryParam", kind: "named" },
  { id: "header", label: "targetHeader", kind: "named" },
  { id: "anyHeader", label: "targetAnyHeader", kind: "string" },
  { id: "cookie", label: "targetCookie", kind: "cookie" },
  { id: "client", label: "targetClient", kind: "cidr" },
  { id: "contentLength", label: "targetContentLength", kind: "number" },
  { id: "headerCount", label: "targetHeaderCount", kind: "number" },
  { id: "country", label: "targetCountry", kind: "string" },
  { id: "asn", label: "targetAsn", kind: "asn" },
  { id: "class", label: "targetClass", kind: "string" },
  { id: "routeKey", label: "targetRouteKey", kind: "string", routeStage: true },
  { id: "user", label: "targetUser", kind: "string", routeStage: true },
  { id: "session", label: "targetSession", kind: "string", routeStage: true },
  { id: "tenant", label: "targetTenant", kind: "string", routeStage: true },
  { id: "apiKey", label: "targetApiKey", kind: "string", routeStage: true },
  { id: "userHash", label: "targetUserHash", kind: "string", routeStage: true },
  {
    id: "apiKeyHash",
    label: "targetApiKeyHash",
    kind: "string",
    routeStage: true,
  },
];

/** The string comparisons. */
export const STRING_OPS = [
  "equals",
  "in",
  "prefix",
  "suffix",
  "contains",
  "glob",
  "regex",
  "exists",
  "length",
] as const;

/** The number comparisons. */
export const NUMBER_OPS = ["equals", "gt", "gte", "lt", "lte"] as const;

/** The ASN comparisons. */
export const ASN_OPS = ["equals", "in", "exists"] as const;

/** A comparison's name. */
export type MatchOp =
  (typeof STRING_OPS)[number] | (typeof NUMBER_OPS)[number] | "cidr";

/** One test, as the builder holds it. */
export interface MatchNode {
  /** Discriminator. */
  readonly kind: "match";
  /** The target's id. */
  readonly target: string;
  /** The header's, query parameter's or cookie's name. */
  readonly name: string;
  /** The comparison. */
  readonly op: MatchOp;
  /** The comparison under `length` (a number comparison). */
  readonly lengthOp: (typeof NUMBER_OPS)[number];
  /** The value, as typed (a list: one per line; `exists`: `true` or `false`). */
  readonly value: string;
  /** Fold case. `undefined`: the target's default. */
  readonly ignoreCase: boolean | undefined;
}

/** A condition, as the builder holds it. */
export type ConditionNode =
  | MatchNode
  | {
      readonly kind: "all" | "any";
      readonly children: readonly ConditionNode[];
    }
  | { readonly kind: "not"; readonly child: ConditionNode }
  /** A shape the builder does not know, kept as written. */
  | { readonly kind: "raw"; readonly json: string };

/** A target's spec. */
export function targetOf(id: string): TargetSpec {
  return TARGETS.find((target) => target.id === id) ?? TARGETS[1]!;
}

/** A new test: the path, by glob. */
export function newMatch(): MatchNode {
  return {
    kind: "match",
    target: "path",
    name: "",
    op: "glob",
    lengthOp: "gt",
    value: "",
    ignoreCase: undefined,
  };
}

/** Kept as written. */
function raw(value: PolicyJson | undefined): ConditionNode {
  return { kind: "raw", json: JSON.stringify(value, null, 2) };
}

/** A list value as the builder types it: one per line. */
function lines(list: PolicyJson | undefined): string | undefined {
  return Array.isArray(list) &&
    list.every((item) => typeof item === "string" || typeof item === "number")
    ? list.join("\n")
    : undefined;
}

/** Reads one comparison object (`{ glob: "…" }`, `{ length: { gt: 4 } }`). */
function comparison(
  kind: TargetSpec["kind"],
  matcher: PolicyObject,
): Pick<MatchNode, "op" | "lengthOp" | "value" | "ignoreCase"> | undefined {
  const { ignoreCase, ...rest } = matcher;
  if (ignoreCase !== undefined && typeof ignoreCase !== "boolean")
    return undefined;
  const keys = Object.keys(rest);
  if (keys.length !== 1) return undefined;
  const op = keys[0]!;
  const value = rest[op];
  const base = { lengthOp: "gt" as const, ignoreCase };
  if (kind === "number") {
    const numberOp = oneOf(NUMBER_OPS, op);
    return numberOp !== undefined && typeof value === "number"
      ? { ...base, op: numberOp, value: String(value) }
      : undefined;
  }
  if (kind === "asn") {
    if (op === "equals" && typeof value === "number")
      return { ...base, op, value: String(value) };
    if (op === "in" && lines(value) !== undefined)
      return { ...base, op, value: lines(value)! };
    if (op === "exists" && typeof value === "boolean")
      return { ...base, op, value: String(value) };
    return undefined;
  }
  if (op === "in") {
    const list = lines(value);
    return list === undefined ? undefined : { ...base, op, value: list };
  }
  if (op === "exists")
    return typeof value === "boolean"
      ? { ...base, op, value: String(value) }
      : undefined;
  if (op === "length") {
    if (!isObject(value)) return undefined;
    const inner = Object.entries(value);
    if (inner.length !== 1) return undefined;
    const [name, n] = inner[0]!;
    const lengthOp = oneOf(NUMBER_OPS, name);
    return lengthOp !== undefined && typeof n === "number"
      ? { ...base, op, lengthOp, value: String(n) }
      : undefined;
  }
  const stringOp = oneOf(STRING_OPS, op);
  return stringOp !== undefined && typeof value === "string"
    ? { ...base, op: stringOp, value }
    : undefined;
}

/** A condition from the policy's JSON; what it does not know is kept raw. */
export function parseCondition(value: PolicyJson | undefined): ConditionNode {
  if (!isObject(value)) return raw(value);
  const keys = Object.keys(value);
  if (keys.length === 1 && (keys[0] === "all" || keys[0] === "any")) {
    const list = value[keys[0]];
    return Array.isArray(list)
      ? { kind: keys[0], children: list.map(parseCondition) }
      : raw(value);
  }
  if (keys.length === 1 && keys[0] === "not")
    return { kind: "not", child: parseCondition(value.not) };
  // A named target carries its name beside the comparison.
  for (const named of ["header", "queryParam"] as const) {
    const name = value[named];
    if (typeof name === "string") {
      const { [named]: _name, ...matcher } = value;
      const parsed = comparison("string", matcher);
      return parsed === undefined
        ? raw(value)
        : { kind: "match", target: named, name, ...parsed };
    }
  }
  if (typeof value.cookie === "string") {
    return keys.length === 2 && typeof value.exists === "boolean"
      ? {
          kind: "match",
          target: "cookie",
          name: value.cookie,
          op: "exists",
          lengthOp: "gt",
          value: String(value.exists),
          ignoreCase: undefined,
        }
      : raw(value);
  }
  if (keys.length !== 1) return raw(value);
  const target = TARGETS.find((item) => item.id === keys[0]);
  const matcher = value[keys[0]!];
  if (target === undefined || !isObject(matcher)) return raw(value);
  if (target.kind === "cidr") {
    const cidr = matcher.cidr;
    const list =
      typeof cidr === "string"
        ? cidr
        : Array.isArray(cidr)
          ? lines(cidr)
          : undefined;
    return Object.keys(matcher).length === 1 && list !== undefined
      ? {
          kind: "match",
          target: target.id,
          name: "",
          op: "cidr",
          lengthOp: "gt",
          value: list,
          ignoreCase: undefined,
        }
      : raw(value);
  }
  const parsed = comparison(target.kind, matcher);
  return parsed === undefined
    ? raw(value)
    : { kind: "match", target: target.id, name: "", ...parsed };
}

/** A number typed, or a reason (`length`: the reason names the target's length). */
function numberOf(
  text: string,
  target: string,
  length = false,
): number | string {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(n)
    ? n
    : getText(CONDITIONS_TEXT)(length ? "lengthNotNumber" : "notNumber", {
        target,
      });
}

/** Every line typed, trimmed, empties dropped. */
function listOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** Why a test's `regex` is refused, or `undefined` (also for a test that is not a regex). */
export function regexVerdict(node: MatchNode): string | undefined {
  if (node.op !== "regex") return undefined;
  if (node.value === "") return getText(CONDITIONS_TEXT)("typePattern");
  return regexRefusal(node.value, node.ignoreCase === true);
}

/** One test as JSON, or the reason it cannot be. */
function matchJson(node: MatchNode): JsonObject | string {
  const t = getText(CONDITIONS_TEXT);
  const target = targetOf(node.target);
  const label = t(target.label);
  if (
    (target.kind === "named" || target.kind === "cookie") &&
    node.name.trim() === ""
  )
    return t("nameIt", { target: label });
  if (target.kind === "cookie") {
    return node.value === "true" || node.value === "false"
      ? { cookie: node.name.trim(), exists: node.value === "true" }
      : t("sayWhetherSent", { target: label });
  }
  if (target.kind === "cidr") {
    const ranges = listOf(node.value);
    if (ranges.length === 0) return t("giveRange", { target: label });
    return { client: { cidr: ranges.length === 1 ? ranges[0] : ranges } };
  }
  let matcher: JsonObject;
  if (target.kind === "number") {
    const n = numberOf(node.value, label);
    if (typeof n === "string") return n;
    matcher = { [node.op]: n };
  } else if (target.kind === "asn") {
    if (node.op === "exists") matcher = { exists: node.value === "true" };
    else if (node.op === "in") {
      const list = listOf(node.value).map(Number);
      if (list.length === 0 || list.some((n) => !Number.isInteger(n)))
        return t("wholeNumberPerLine", { target: label });
      matcher = { in: list };
    } else {
      const n = numberOf(node.value, label);
      if (typeof n === "string") return n;
      matcher = { equals: n };
    }
  } else {
    switch (node.op) {
      case "in": {
        const list = listOf(node.value);
        if (list.length === 0) return t("valuePerLine", { target: label });
        matcher = { in: list };
        break;
      }
      case "exists":
        matcher = { exists: node.value !== "false" };
        break;
      case "length": {
        const n = numberOf(node.value, label, true);
        if (typeof n === "string") return n;
        matcher = { length: { [node.lengthOp]: n } };
        break;
      }
      case "regex": {
        const refused = regexVerdict(node);
        if (refused !== undefined)
          return t("regexRefused", { target: label, reason: refused });
        matcher = { regex: node.value };
        break;
      }
      default:
        if (node.value === "") return t("typeValue", { target: label });
        matcher = { [node.op]: node.value };
    }
    if (node.ignoreCase !== undefined) matcher.ignoreCase = node.ignoreCase;
  }
  return target.kind === "named"
    ? { [target.id]: node.name.trim(), ...matcher }
    : { [target.id]: matcher };
}

/** The condition as the policy's JSON, or the first reason it cannot be. */
export function conditionJson(
  node: ConditionNode,
): { json: JsonObject } | { error: string } {
  switch (node.kind) {
    case "match": {
      const json = matchJson(node);
      return typeof json === "string" ? { error: json } : { json };
    }
    case "not": {
      const child = conditionJson(node.child);
      return "error" in child ? child : { json: { not: child.json } };
    }
    case "all":
    case "any": {
      if (node.children.length === 0)
        return {
          error: getText(CONDITIONS_TEXT)("groupNeedsTest", {
            kind: node.kind,
          }),
        };
      const out: JsonObject[] = [];
      for (const child of node.children) {
        const json = conditionJson(child);
        if ("error" in json) return json;
        out.push(json.json);
      }
      return { json: { [node.kind]: out } };
    }
    case "raw":
      try {
        const json = parseJson(node.json);
        return typeof json !== "object" || json === null || Array.isArray(json)
          ? { error: getText(CONDITIONS_TEXT)("rawNotAnObject") }
          : { json };
      } catch {
        return { error: getText(CONDITIONS_TEXT)("rawDoesNotParse") };
      }
  }
}
