/**
 * The one runner (`validateStandard`) and the one issue shape.
 *
 * Every issue the core produces keeps one rule: it never carries the
 * received value. Vendors quote it in their messages (valibot
 * always, arktype, yup, zod for an unknown key), so a message found to quote
 * a received value is replaced by a generic one; only the path's keys are
 * copied, never a segment's value. The scrub runs only on failure.
 *
 * A message is compared with what its issue is about: the value at the
 * issue's path (its leaves, and its keys when it is an object) and the
 * path's own keys (an unknown key reported at its own path, valibot's and
 * arktype's, is the path's last). Not the rest of the value, nor the keys
 * beside it, so a schema's own words (`Expected one of "waiting", "active"`,
 * `Expected "job"`) survive another field holding `"waiting"` or named
 * `job`. A root issue, or a path the value does not lead along, is compared
 * with the whole value; so is every issue under the `"whole"`
 * {@link ScrubScope}. That fallback also compares the value's keys of three
 * or more characters unquoted, as whole words (yup's `unspecified keys: …`),
 * and so does a path-scoped issue with the keys of the value at its path
 * (yup's `o field has unspecified keys: …` at `o`): a `refine` on an object
 * whose message names one of its keys is withheld, unless it reports at
 * that key's own path.
 */
import type { StandardSchemaV1 } from "./standardSchema";
import type {
  GuardOptions,
  MaybePromise,
  StandardOutcome,
  ValidationIssue,
} from "./model";
import type { PathFacts } from "./issueRules";
import { issueRule } from "./issueRules";
import { isPromiseLike } from "./model";
import { checkProtoKeyRule, stripProtoKeys } from "./protoKeys";

/** The issue-wording options a runner honours. */
export type IssueFormat = Pick<GuardOptions, "messages" | "redactPaths">;

/**
 * What of the received value an issue's message is compared with.
 * `"path"` (a schema's issues): the value at the issue's path, its keys of
 * three or more characters unquoted too, and the path's keys; the whole
 * value for a root issue, its keys likewise. `"whole"` (a response `refine`'s, which sees
 * every part): the whole received value, wherever the issue points.
 */
export type ScrubScope = "path" | "whole";

/** `validateStandard`'s options: the issue wording, and the proto-key rule. */
export type RunOptions = Pick<
  GuardOptions,
  "messages" | "redactPaths" | "stripProtoKeys"
>;

/** At most this many received leaves are compared with a message. */
const MAX_LEAVES = 256;
/** And none deeper than this. */
const MAX_DEPTH = 8;
/** A vendor code safe to quote: a short identifier, never data. */
const SAFE_CODE = /^[\w.:-]{1,64}$/;

/**
 * Applies `f` to a value or a promise of one, staying synchronous when the
 * input is. Not named `then`: a module exporting `then` is a thenable, and
 * `await import()` of it would call that function.
 */
export function andThen<A, B>(
  value: MaybePromise<A>,
  f: (resolved: A) => MaybePromise<B>,
): MaybePromise<B> {
  return isPromiseLike(value) ? Promise.resolve(value).then(f) : f(value);
}

/** The vendor's issue code (zod, arktype) or type (valibot), when it is a safe identifier. */
function issueCode(issue: StandardSchemaV1.Issue): string | undefined {
  const found =
    "code" in issue && typeof issue.code === "string"
      ? issue.code
      : "type" in issue
        ? issue.type
        : undefined;
  return typeof found === "string" && SAFE_CODE.test(found) ? found : undefined;
}

/** The generic message that replaces a vendor's. */
function genericMessage(issue: StandardSchemaV1.Issue): string {
  const code = issueCode(issue);
  return code === undefined ? "Invalid value" : `Invalid value (${code})`;
}

/** Escapes `text` for use inside a regular expression. */
const escape = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether a short token (a one- or two-character string or number, a
 * boolean) is quoted as a received value: after a word vendors use for it (`received 7`,
 * `(was true)`, `` value was: `7` ``), or in quotes.
 */
function quotesShort(message: string, token: string): boolean {
  const t = escape(token);
  return new RegExp(
    `(?:received|was|value|got|given)[^A-Za-z0-9]{0,4}${t}(?![\\w.])|["'\`]${t}["'\`]`,
    "i",
  ).test(message);
}

/** Records the tokens of one leaf that a message must not contain. */
interface Forbidden {
  /** Substrings that must not appear (long strings and numbers, quoted forms). */
  plain: string[];
  /** Short tokens matched only in a quoting context ({@link quotesShort}). */
  short: string[];
  /**
   * Keys of three or more characters, matched unquoted as whole words
   * ({@link namesKey}); filled from the whole value, or under `"path"` the
   * value at the issue's path.
   * Capped at `MAX_LEAVES` on their own, so they never crowd out a leaf.
   */
  keys: string[];
}

/**
 * Whether `message` names `key` as a whole word: not inside a longer word,
 * so `state` is not found in `statement`.
 */
function namesKey(message: string, key: string): boolean {
  return new RegExp(`(?<!\\w)${escape(key)}(?!\\w)`).test(message);
}

/**
 * Adds `value`'s leaves (and quoted keys) to `out`, and with `bareKeys` its
 * keys of three or more characters unquoted; bounded, run only on failure.
 * Returns `out`.
 */
function readLeaves(
  value: unknown,
  out: Forbidden,
  depth: number,
  bareKeys = false,
): Forbidden {
  if (out.plain.length + out.short.length >= MAX_LEAVES) return out;
  switch (typeof value) {
    case "string":
      if (value.length >= 3) out.plain.push(value);
      else if (value.length > 0) {
        out.plain.push(JSON.stringify(value));
        out.short.push(value);
      }
      return out;
    case "number":
    case "bigint": {
      const text = String(value);
      if (text.length >= 3) out.plain.push(text);
      else out.short.push(text);
      return out;
    }
    case "boolean":
      out.short.push(String(value));
      return out;
    case "object": {
      if (value === null || depth >= MAX_DEPTH) return out;
      if (value instanceof Date) {
        if (!Number.isNaN(value.getTime())) out.plain.push(value.toISOString());
        return out;
      }
      if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return out;
      const isArray = Array.isArray(value);
      for (const k of Object.keys(value)) {
        if (!isArray) {
          out.plain.push(JSON.stringify(k));
          if (bareKeys && k.length >= 3 && out.keys.length < MAX_LEAVES) {
            out.keys.push(k);
          }
        }
        readLeaves(Reflect.get(value, k), out, depth + 1, bareKeys);
        if (out.plain.length + out.short.length >= MAX_LEAVES) return out;
      }
      return out;
    }
    default:
      return out;
  }
}

/** The segment's key, whether the vendor gives a bare key or a `{ key }` object. */
function segmentKey(
  segment: PropertyKey | StandardSchemaV1.PathSegment,
): PropertyKey {
  return typeof segment === "object" && segment !== null && "key" in segment
    ? segment.key
    : segment;
}

/**
 * Walks `path` through `received` and adds the value at its end to `out`
 * ({@link readLeaves}, with `bareKeys`), returning `out`. Returns
 * `undefined`, having added nothing, for a root issue (an empty path) and
 * for a path that does not lead along the value (a segment past a value
 * that is not an object).
 */
function readAtPath(
  received: unknown,
  path: StandardSchemaV1.Issue["path"],
  out: Forbidden,
  bareKeys: boolean,
): Forbidden | undefined {
  if (path === undefined || path.length === 0) return undefined;
  let value = received;
  for (const segment of path) {
    if (typeof value !== "object" || value === null) return undefined;
    value = Reflect.get(value, segmentKey(segment));
  }
  return readLeaves(value, out, 0, bareKeys);
}

/**
 * Whether `issue`'s message quotes anything received, each bounded. Under
 * `"path"`: the value at the issue's path (its leaves, and its keys when it
 * is an object) and the path's own keys (quoted); the whole value for a
 * root issue or a path that does not lead along it; either way with the
 * compared value's keys of three or more characters also unquoted
 * ({@link namesKey}). Under `"whole"`: the value at the path first, so it is
 * inside the bound, then the whole value, keys quoted only.
 */
function quotesReceived<TReceived>(
  issue: StandardSchemaV1.Issue,
  received: TReceived,
  scope: ScrubScope,
): boolean {
  const message = issue.message;
  const tokens: Forbidden = { plain: [], short: [], keys: [] };
  // Under "path", the keys at the path unquoted too (yup's nested
  // `unspecified keys: …`); a response refine's "whole" stays quoted.
  if (
    readAtPath(received, issue.path, tokens, scope === "path") === undefined
  ) {
    // The whole value: a root issue, or a path that does not lead along it.
    readLeaves(received, tokens, 0, true);
  } else if (scope === "whole") {
    readLeaves(received, tokens, 0);
  }
  for (const segment of issue.path ?? []) {
    const key = segmentKey(segment);
    if (typeof key === "string") tokens.plain.push(JSON.stringify(key));
  }
  for (const token of tokens.plain) {
    if (message.includes(token)) return true;
  }
  for (const token of tokens.short) {
    if (quotesShort(message, token)) return true;
  }
  for (const key of tokens.keys) {
    if (namesKey(message, key)) return true;
  }
  return false;
}

/** The issue's message with any received value withheld, per `format`. */
function scrubbedMessage<TReceived>(
  issue: StandardSchemaV1.Issue,
  received: TReceived,
  format: IssueFormat | undefined,
  scope: ScrubScope,
): string {
  if (format?.messages === "generic") return genericMessage(issue);
  const message = typeof issue.message === "string" ? issue.message : "";
  if (message.length === 0) return genericMessage(issue);
  return quotesReceived(issue, received, scope)
    ? genericMessage(issue)
    : message;
}

/**
 * What `value` holds at `path` from segment `at` on ({@link PathFacts}):
 * never the value itself.
 */
export function readFacts(
  value: unknown,
  path: StandardSchemaV1.Issue["path"],
  at = 0,
): PathFacts {
  if (path === undefined || at === path.length) {
    return { missing: value === undefined, array: Array.isArray(value) };
  }
  if (typeof value !== "object" || value === null) {
    return { missing: false, array: false };
  }
  return readFacts(Reflect.get(value, segmentKey(path[at])), path, at + 1);
}

/**
 * A schema's own params without any that repeats what was received at the
 * issue's path (the whole value, for a root issue or a path that does not
 * lead along it), so they never carry received data; `undefined` when none
 * is left.
 */
function withoutReceived<TReceived>(
  params: Readonly<Record<string, string | number | boolean>> | undefined,
  issue: StandardSchemaV1.Issue,
  received: TReceived,
): Readonly<Record<string, string | number | boolean>> | undefined {
  if (params === undefined) return undefined;
  const tokens: Forbidden = { plain: [], short: [], keys: [] };
  if (readAtPath(received, issue.path, tokens, false) === undefined) {
    readLeaves(received, tokens, 0);
  }
  const kept: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [name, value] of Object.entries(params)) {
    const text = String(value);
    if (
      tokens.plain.includes(text) ||
      tokens.plain.includes(JSON.stringify(text)) ||
      tokens.short.includes(text)
    ) {
      continue;
    }
    kept[name] = value;
    count++;
  }
  return count === 0 ? undefined : kept;
}

/** Renders a Standard Schema issue path as a dotted string of its keys. */
export function formatPath(issue: StandardSchemaV1.Issue): string {
  if (!issue.path || issue.path.length === 0) return "";
  return issue.path.map((segment) => String(segmentKey(segment))).join(".");
}

/**
 * Flattens a vendor's issues into {@link ValidationIssue}s for one part.
 * Run only on failure. Each issue's machine rule (`keyword`, `params`) is
 * the one it carries, else the one its vendor names (`./issueRules`).
 *
 * @param issues    The vendor's issues.
 * @param received  The value they are about, which their messages must not quote.
 * @param target    The part's name, reported on every issue.
 * @param key       The declared key, reported on every issue.
 * @param mediaType The declared media type, reported on every issue.
 * @param format    How issues are worded: `messages: "generic"` and `redactPaths`.
 * @param scope     What of `received` a message is compared with (a {@link ScrubScope}).
 *   Default `"path"`; a response `refine` passes `"whole"`.
 */
export function toIssues<TTarget extends string, TReceived>(
  issues: readonly StandardSchemaV1.Issue[],
  received: TReceived,
  target: TTarget,
  key: string | undefined,
  mediaType: string | undefined,
  format: IssueFormat | undefined,
  scope: ScrubScope = "path",
): ValidationIssue<TTarget>[] {
  return issues.map((issue) => {
    const out: ValidationIssue<TTarget> = {
      target,
      message: scrubbedMessage(issue, received, format, scope),
      path: format?.redactPaths === true ? "" : formatPath(issue),
    };
    if (key !== undefined) out.key = key;
    if (mediaType !== undefined) out.mediaType = mediaType;
    const found = issueRule(issue, readFacts(received, issue.path));
    if (found !== undefined) {
      out.keyword = found.keyword;
      const params =
        found.own === true
          ? withoutReceived(found.params, issue, received)
          : found.params;
      if (params !== undefined) out.params = params;
    }
    return out;
  });
}

/**
 * Runs `schema` on `value`, with the key given raw (a status may be the
 * number `200`), converting it to a string only if there are issues. The
 * guards' entry point; {@link validateStandard} is the public one.
 */
export function runSchema<
  O,
  TTarget extends string,
  I = StandardSchemaV1.InferInput<StandardSchemaV1>,
  TValue = I,
>(
  schema: StandardSchemaV1<I, O>,
  value: TValue,
  target: TTarget,
  key: string | number | undefined,
  mediaType: string | undefined,
  format: IssueFormat | undefined,
): MaybePromise<StandardOutcome<O, TTarget>> {
  const settle = (
    result: StandardSchemaV1.Result<O>,
  ): StandardOutcome<O, TTarget> =>
    result.issues
      ? {
          ok: false,
          issues: toIssues(
            result.issues,
            value,
            target,
            key === undefined ? undefined : String(key),
            mediaType,
            format,
          ),
        }
      : { ok: true, value: result.value };
  const result = schema["~standard"].validate(value);
  // Any thenable is async, not only a Promise: a vendor's own thenable would
  // otherwise read as a result with no `issues`, a pass.
  return isPromiseLike(result)
    ? Promise.resolve(result).then(settle)
    : settle(result);
}

/**
 * The one runner (plan V-D2): validates `value` with `schema` and flattens
 * any issues under `target`, with no received value in them.
 *
 * Synchronous when the vendor is (zod, valibot, arktype, a hand-rolled sync
 * schema); a Promise only when the vendor returns one (yup, an async schema).
 *
 * Given `options.stripProtoKeys`, `value`'s prototype-pollution keys are
 * stripped in place first, by that rule: `"nest"`, Nest 12's (every own
 * `__proto__` and `prototype` key, and `constructor` keys, recursively), or
 * `"minimal"` (own `__proto__` keys, and `constructor` keys holding an object
 * with a `prototype`). Unset, nothing is stripped: this runner also checks
 * values a server built itself (a response body, whose `__proto__`-named key
 * is data). The input entry points pass a rule, `"nest"` by default:
 * `validate()`'s request targets, the guards' receivers and @bunnery/nest's pipes.
 * A caller validating untrusted input itself must pass `stripProtoKeys` too.
 * A `{"__proto__": …}` body would otherwise crash yup (a 500) or reach a
 * vendor that assigns it.
 *
 * @param schema    Any Standard Schema.
 * @param value     The value to check; given `stripProtoKeys`, its prototype-pollution keys are deleted.
 * @param target    The part's name, reported on every issue (`"body"`, `"payload"`).
 * @param key       The declared key, reported on every issue (a status, a message type).
 * @param mediaType The declared media type, reported on every issue.
 * @param options   How issues are worded (`messages: "generic"` and
 *   `redactPaths`), and which proto keys are stripped (`stripProtoKeys`:
 *   none when unset; anything but `"nest"` or `"minimal"` throws a
 *   `TypeError`).
 */
export function validateStandard<I, O, TTarget extends string>(
  schema: StandardSchemaV1<I, O>,
  value: unknown,
  target: TTarget,
  key?: string,
  mediaType?: string,
  options?: RunOptions,
): MaybePromise<StandardOutcome<O, TTarget>> {
  const rule = checkProtoKeyRule("validateStandard()", options?.stripProtoKeys);
  if (rule !== undefined) stripProtoKeys(value, rule);
  return runSchema(schema, value, target, key, mediaType, options);
}
