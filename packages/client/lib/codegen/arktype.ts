/**
 * OpenAPI to runtime arktype schemas: the module `bun-client generate
 * --arktype` writes beside the route map, which the client loads lazily as
 * its built-in schemas (`schemas: () => import(…)`). It is the zod module's
 * counterpart (`./zod`): the same parts, statuses, warnings and looseness,
 * written for arktype 2 or 3.
 *
 * - **Definitions, not inference.** Every schema is `type.raw(definition)`:
 *   arktype checks the definition when the module loads, and the compiler
 *   does not re-parse each string at the type level, so a large document
 *   costs the app's type check nothing. The client's types come from the
 *   route map, not from these constants.
 * - **One syntax for both majors.** Only what arktype 2.2 and 3.0 read alike
 *   is written: string keywords and ranges (`"string.email"`,
 *   `"0 <= number.integer <= 10"`), object definitions (`"key?"` for an
 *   optional key, a backslash before a key arktype would read as syntax),
 *   tuple expressions (`[a, "|", b]`, `[a, "&", b]`, `[a, "[]"]`,
 *   `["===", …values]`), regular-expression literals and other `Type`s.
 * - **Loose objects**, as arktype's objects are by default: a key the
 *   document does not declare is kept and not checked, requests included.
 * - **Components** are exported constants, each after the components it
 *   refers to. Components that refer to each other (or one to itself) are
 *   defined together in a `scope`, under an alias of their own (the
 *   constant's name and a `_`, which no arktype keyword ends with), and
 *   exported from it.
 * - **What is checked** is what the zod module checks, with three
 *   differences, each looser than the document: a file is checked as a
 *   `File`, not its size or media types (each such field is named in the
 *   warnings); `date-time` and `date` are both `string.date.iso`, which
 *   takes either; and a `multipleOf` that is not a whole number, or a bound
 *   arktype's syntax cannot write (an exponent), is not checked (warned).
 * - **What admits nothing is `never`.** arktype reduces an intersection as
 *   it builds it and refuses one no value satisfies (an `allOf` of a string
 *   and a number, two enums with nothing in common, a minimum above the
 *   maximum), which would stop the whole module loading. The emitter works
 *   out where that happens and writes `never` there, with a warning. It
 *   takes an enum value against a format (`email`, `uuid`, `date`, `uri`)
 *   as refused, since the formats differ between arktype's majors: the one
 *   place the module can be stricter than the document, and warned.
 *
 * The module is laid out as Prettier lays it out (`./doc`), so `bun fmt`
 * leaves it unchanged (`__tests__/codegen/format.test.ts`).
 */
import type { DocObject, DocValue } from "./json";
import type { FoundOperation, Parameter } from "./openapi";
import type { Doc } from "./doc";
import type { SchemaContext } from "./schema";
import type { ParsedChannel } from "./asyncapi";
import type { FileField } from "./form";
import type { Expr, Warning } from "./zod";
import { pathParams } from "../path";
import { hardline, join, printDoc } from "./doc";
import { framingOf, splitMultipart } from "./form";
import { declaredHeaders, isStringSchema } from "./headers";
import { componentIdentifiers, RESERVED } from "./openapi";
import { jsDoc, quote } from "./print";
import {
  componentOf,
  enumeratedKeys,
  INEXPRESSIBLE,
  isRecord,
  mediaKind,
  resolvePointer,
} from "./schema";
import {
  assignment,
  atom,
  call,
  isBound,
  literal,
  parameterSchemaOf,
  printArguments,
  printExpr,
  referencedComponents,
  regexLiteral,
  SHORT,
  str,
} from "./zod";

/* ------------------------------------------------------------------------ */
/* Definitions.                                                              */
/* ------------------------------------------------------------------------ */

/** An arktype definition, as the emitter builds one before writing it. */
type Def =
  | {
      /** A string definition: a keyword, a range, a literal union of keywords. */
      readonly kind: "string";
      /** Its text (`"string.email"`, `"0 <= number <= 10"`). */
      readonly text: string;
    }
  | {
      /** A regular-expression literal, which arktype reads as a string matching it. */
      readonly kind: "regex";
      /** The literal, as `regexLiteral` writes it. */
      readonly expr: Expr;
      /** The pattern, as the document gives it. */
      readonly pattern: string;
    }
  | {
      /** An object definition. */
      readonly kind: "object";
      /** Its keys in order: the name as the value carries it, the definition, whether it may be absent. */
      readonly members: readonly (readonly [
        name: string,
        def: Def,
        optional: boolean,
      ])[];
    }
  | {
      /** A record: every key's value checked by one definition (`"[string]"`). */
      readonly kind: "record";
      /** The values' definition. */
      readonly value: Def;
    }
  | {
      /** An array of one definition, with its lengths. */
      readonly kind: "array";
      /** The elements' definition. */
      readonly element: Def;
      /** The fewest elements, when bounded. */
      readonly min?: number;
      /** The most elements, when bounded. */
      readonly max?: number;
    }
  | {
      /** A tuple: fixed elements, then (unless closed) a rest. */
      readonly kind: "tuple";
      /** The fixed elements, in order. */
      readonly elements: readonly Def[];
      /** The rest's element definition; `undefined` for a closed tuple. */
      readonly rest: Def | undefined;
      /** The fewest elements, when bounded. */
      readonly min?: number;
      /** The most elements, when bounded. */
      readonly max?: number;
    }
  | {
      /** A union (`"|"`) or an intersection (`"&"`) of two or more definitions. */
      readonly kind: "or" | "and";
      /** The members, in order. */
      readonly members: readonly Def[];
    }
  | {
      /** Exactly one of these values (`["===", …]`). */
      readonly kind: "unit";
      /** The values. */
      readonly values: readonly (string | number | boolean | null)[];
    }
  | {
      /** A component: its constant, or its alias inside the scope defining it. */
      readonly kind: "ref";
      /** The constant's identifier, or the alias. */
      readonly name: string;
      /** Whether `name` is a scope alias (written as a string). */
      readonly alias: boolean;
    };

/** A string definition. */
const keyword = (text: string): Def => ({ kind: "string", text });

/** `"unknown"`. */
const UNKNOWN: Def = keyword("unknown");

/** Whether `def` is `"unknown"`. */
function isUnknown(def: Def): boolean {
  return def.kind === "string" && def.text === "unknown";
}

/**
 * The definition as one word, or words joined by `|`, which a union or an
 * array may write inline (`"string | null"`, `"Tree_[]"`): a keyword or a
 * union of them, or a scope alias. `undefined` for anything else.
 */
function wordOf(def: Def): string | undefined {
  if (def.kind === "ref") return def.alias ? def.name : undefined;
  if (def.kind === "array")
    return def.min === undefined && def.max === undefined
      ? arrayWord(def.element)
      : undefined;
  if (def.kind !== "string") return undefined;
  return /^[a-z_][\w.]*(?:\[\])*(?: \| [a-z_][\w.]*(?:\[\])*)*$/i.test(def.text)
    ? def.text
    : undefined;
}

/** The array of `def` as a word (`"string[]"`, `"(string | null)[]"`); `undefined` when `def` is not a word. */
function arrayWord(def: Def): string | undefined {
  const word = wordOf(def);
  if (word === undefined) return undefined;
  return word.includes("|") ? `(${word})[]` : `${word}[]`;
}

/** The union of `members`, duplicates dropped; one member is itself; `"unknown"` absorbs. */
function unionOf(members: readonly Def[]): Def {
  const out: Def[] = [];
  const seen = new Set<string>();
  for (const member of members) {
    if (isUnknown(member)) return UNKNOWN;
    const key = JSON.stringify(member, (_key, value: DocValue | undefined) =>
      value === undefined ? null : value,
    );
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(member);
  }
  if (out.length === 0) return keyword("never");
  if (out.length === 1) return out[0];
  // The words as one string, where the first of them stood: it reads
  // better than a nest of tuples.
  const words = out.map(wordOf);
  const joined = words.filter((word) => word !== undefined);
  if (joined.length < 2) return { kind: "or", members: out };
  const merged = keyword(joined.join(" | "));
  const first = words.findIndex((word) => word !== undefined);
  const kept = out.flatMap((member, index) =>
    words[index] === undefined ? [member] : index === first ? [merged] : [],
  );
  return kept.length === 1 ? kept[0] : { kind: "or", members: kept };
}

/** The intersection of `members`; `"unknown"` members dropped. */
function intersectionOf(members: readonly Def[]): Def {
  const out = members.filter((member) => !isUnknown(member));
  if (out.length === 0) return UNKNOWN;
  if (out.length === 1) return out[0];
  return { kind: "and", members: out };
}

/** A bound as arktype's string syntax writes it; `undefined` for one it cannot (an exponent). */
function boundText(value: number): string | undefined {
  const text = String(value);
  return /^-?\d+(?:\.\d+)?$/.test(text) ? text : undefined;
}

/** `base` within its bounds: `"1 <= base <= 3"`, `"base >= 1"`, `"base < 3"`, or `base`. */
function ranged(
  base: string,
  lower: readonly [text: string, exclusive: boolean] | undefined,
  upper: readonly [text: string, exclusive: boolean] | undefined,
): string {
  if (lower !== undefined && upper !== undefined)
    return `${lower[0]} ${lower[1] ? "<" : "<="} ${base} ${upper[1] ? "<" : "<="} ${upper[0]}`;
  if (lower !== undefined)
    return `${base} ${lower[1] ? ">" : ">="} ${lower[0]}`;
  if (upper !== undefined)
    return `${base} ${upper[1] ? "<" : "<="} ${upper[0]}`;
  return base;
}

/** A length range: `[min, max]` as written bounds, either `undefined` when absent. */
function lengths(
  min: number | undefined,
  max: number | undefined,
): [
  lower: readonly [string, boolean] | undefined,
  upper: readonly [string, boolean] | undefined,
] {
  return [
    min === undefined ? undefined : [String(min), false],
    max === undefined ? undefined : [String(max), false],
  ];
}

/* ------------------------------------------------------------------------ */
/* What a definition admits, for the intersections arktype refuses.         */
/* ------------------------------------------------------------------------ */

/** A range of numbers or lengths: `undefined` ends are open. */
interface Range {
  /** The lower bound. */
  readonly min?: number;
  /** Whether the lower bound itself is out. */
  readonly minExclusive?: boolean;
  /** The upper bound. */
  readonly max?: number;
  /** Whether the upper bound itself is out. */
  readonly maxExclusive?: boolean;
}

/**
 * What a definition admits, as far as deciding that two of them share no
 * value takes: arktype reduces an intersection as it builds it, and throws
 * when the result admits nothing (two domains, two ranges, a value a pattern
 * refuses, a required key either way, a tuple's length or element).
 */
type Facts =
  | {
      /** Anything (unknown, a reference inside a cycle). */
      readonly kind: "any";
    }
  | {
      /** Nothing. */
      readonly kind: "never";
    }
  | {
      /** Any of these. */
      readonly kind: "union";
      /** The members. */
      readonly members: readonly Facts[];
    }
  | {
      /** All of these. */
      readonly kind: "all";
      /** The members. */
      readonly members: readonly Facts[];
    }
  | {
      /** Exactly one of these primitive values. */
      readonly kind: "units";
      /** The values. */
      readonly values: readonly (string | number | boolean | null)[];
    }
  | {
      /** A string. */
      readonly kind: "string";
      /** Its length. */
      readonly length: Range;
      /** A pattern it matches. */
      readonly pattern?: string;
      /** The format keyword it is checked with (`"string.email"`). */
      readonly format?: string;
    }
  | {
      /** A number. */
      readonly kind: "number";
      /** Its range. */
      readonly range: Range;
      /** A whole multiple of this (1 for an integer). */
      readonly step?: number;
    }
  | {
      /** `true` or `false`. */
      readonly kind: "boolean";
    }
  | {
      /** `undefined`. */
      readonly kind: "undefined";
    }
  | {
      /** A `File`. */
      readonly kind: "file";
    }
  | {
      /** An object: its declared keys, and the index signature's value. */
      readonly kind: "object";
      /** The declared keys: their facts and whether they may be absent. */
      readonly keys: ReadonlyMap<string, readonly [Facts, boolean]>;
      /** Every key's value (`"[string]"`), when given. */
      readonly index?: Facts;
    }
  | {
      /** An array or a tuple: the fixed elements, the rest, the length. */
      readonly kind: "sequence";
      /** The fixed elements, in order. */
      readonly fixed: readonly Facts[];
      /** Every later element; `undefined` for a closed tuple. */
      readonly rest: Facts | undefined;
      /** The length. */
      readonly length: Range;
    };

const ANY: Facts = { kind: "any" };
const NEVER: Facts = { kind: "never" };

/** A range's ends as arktype's string syntax writes them, read back. */
const RANGED =
  /^(?:(-?\d+(?:\.\d+)?) (<=?) )?([a-z_][\w.]*)(?: % (\d+))?(?: ([<>]=?) (-?\d+(?:\.\d+)?))?$/i;

/** The facts of one string definition (a keyword, a range, words joined by `|`). */
function wordFacts(text: string): Facts {
  if (text.includes(" | "))
    return { kind: "union", members: text.split(" | ").map(wordFacts) };
  if (text.endsWith("[]"))
    return {
      kind: "sequence",
      fixed: [],
      rest: wordFacts(text.slice(0, -2).replace(/^\((.*)\)$/, "$1")),
      length: {},
    };
  const match = RANGED.exec(text);
  if (match === null) return ANY;
  const [, low, lowOp, base, step, highOp, high] = match;
  const range: { -readonly [K in keyof Range]: Range[K] } = {};
  if (low !== undefined) {
    range.min = Number(low);
    range.minExclusive = lowOp === "<";
  }
  if (highOp !== undefined) {
    const bound = Number(high);
    if (highOp.startsWith("<")) {
      range.max = bound;
      range.maxExclusive = highOp === "<";
    } else {
      range.min = bound;
      range.minExclusive = highOp === ">";
    }
  }
  if (base === "string") return { kind: "string", length: range };
  if (base.startsWith("string."))
    return { kind: "string", length: range, format: base };
  if (base === "number" || base === "number.integer")
    return {
      kind: "number",
      range,
      ...(step !== undefined
        ? { step: Number(step) }
        : base === "number.integer"
          ? { step: 1 }
          : {}),
    };
  switch (base) {
    case "boolean":
      return { kind: "boolean" };
    case "null":
      return { kind: "units", values: [null] };
    case "undefined":
      return { kind: "undefined" };
    case "never":
      return NEVER;
    case "File":
      return { kind: "file" };
    default:
      // `unknown`, and a scope alias: anything, as far as this can tell.
      return ANY;
  }
}

/**
 * What `def` admits. A component is looked up in `defined`: by its
 * constant's identifier, or (inside a cycle) by `alias:` and its alias;
 * one already being looked up, or not there, admits anything.
 */
function factsOf(
  def: Def,
  defined: ReadonlyMap<string, Def>,
  visiting: ReadonlySet<string> = new Set(),
): Facts {
  const recurse = (child: Def): Facts => factsOf(child, defined, visiting);
  switch (def.kind) {
    case "string":
      return wordFacts(def.text);
    case "regex":
      return { kind: "string", length: {}, pattern: def.pattern };
    case "unit":
      return { kind: "units", values: def.values };
    case "ref": {
      const key = def.alias ? `alias:${def.name}` : def.name;
      const target = visiting.has(key) ? undefined : defined.get(key);
      return target === undefined
        ? ANY
        : factsOf(target, defined, new Set([...visiting, key]));
    }
    case "or":
      return {
        kind: "union",
        members: def.members.map((member) => recurse(member)),
      };
    case "and":
      return {
        kind: "all",
        members: def.members.map((member) => recurse(member)),
      };
    case "object":
      return {
        kind: "object",
        keys: new Map(
          def.members.map(([name, child, optional]) => [
            name,
            [recurse(child), optional],
          ]),
        ),
      };
    case "record":
      return {
        kind: "object",
        keys: new Map(),
        index: recurse(def.value),
      };
    case "array":
      return {
        kind: "sequence",
        fixed: [],
        rest: recurse(def.element),
        length: { min: def.min, max: def.max },
      };
    case "tuple":
      return {
        kind: "sequence",
        fixed: def.elements.map((element) => recurse(element)),
        rest: def.rest === undefined ? undefined : recurse(def.rest),
        length: { min: def.min, max: def.max },
      };
  }
}

/** Whether two ranges share no point. */
function rangesDisjoint(a: Range, b: Range): boolean {
  const low =
    a.min === undefined ||
    (b.min !== undefined &&
      (b.min > a.min || (b.min === a.min && b.minExclusive === true)))
      ? { at: b.min, out: b.minExclusive === true }
      : { at: a.min, out: a.minExclusive === true };
  const high =
    a.max === undefined ||
    (b.max !== undefined &&
      (b.max < a.max || (b.max === a.max && b.maxExclusive === true)))
      ? { at: b.max, out: b.maxExclusive === true }
      : { at: a.max, out: a.maxExclusive === true };
  if (low.at === undefined || high.at === undefined) return false;
  return low.at > high.at || (low.at === high.at && (low.out || high.out));
}

/** Whether `value` is in `range`. */
function inRange(value: number, range: Range): boolean {
  return !rangesDisjoint(range, { min: value, max: value });
}

/** Whether `facts` admits the primitive `value`. */
function admits(
  facts: Facts,
  value: string | number | boolean | null,
): boolean {
  switch (facts.kind) {
    case "any":
      return true;
    case "never":
      return false;
    case "union":
      return facts.members.some((member) => admits(member, value));
    case "all":
      return facts.members.every((member) => admits(member, value));
    case "units":
      return facts.values.includes(value);
    case "string": {
      if (typeof value !== "string") return false;
      if (!inRange([...value].length, facts.length)) return false;
      // arktype checks a value against a format as it builds the
      // intersection, and the formats differ between its majors: taken as
      // refused, so the intersection is never rather than refused at load.
      if (facts.format !== undefined) return false;
      if (facts.pattern === undefined) return true;
      try {
        return new RegExp(facts.pattern).test(value);
      } catch {
        return true;
      }
    }
    case "number":
      return (
        typeof value === "number" &&
        inRange(value, facts.range) &&
        (facts.step === undefined || value % facts.step === 0)
      );
    case "boolean":
      return typeof value === "boolean";
    default:
      // `undefined`, objects, sequences and files hold no primitive.
      return false;
  }
}

/** A sequence's length range, its fixed elements and rest included. */
function sequenceLength(facts: Extract<Facts, { kind: "sequence" }>): Range {
  const fixed = facts.fixed.length;
  return {
    min: Math.max(fixed, facts.length.min ?? 0),
    ...(facts.rest === undefined
      ? { max: Math.min(fixed, facts.length.max ?? fixed) }
      : facts.length.max === undefined
        ? {}
        : { max: facts.length.max }),
  };
}

/** The tighter of two ranges. */
function narrower(a: Range, b: Range): Range {
  const min =
    a.min === undefined ||
    (b.min !== undefined &&
      (b.min > a.min || (b.min === a.min && b.minExclusive === true)))
      ? b
      : a;
  const max =
    a.max === undefined ||
    (b.max !== undefined &&
      (b.max < a.max || (b.max === a.max && b.maxExclusive === true)))
      ? b
      : a;
  return {
    ...(min.min === undefined
      ? {}
      : { min: min.min, minExclusive: min.minExclusive === true }),
    ...(max.max === undefined
      ? {}
      : { max: max.max, maxExclusive: max.maxExclusive === true }),
  };
}

/** Past this many members, a union is taken to admit anything (an intersection distributes over each). */
const UNION_LIMIT = 64;

/**
 * What `a` and `b` admit together, as arktype reduces their intersection
 * while building it; `never` where it would refuse to. Looser where it
 * cannot tell (two patterns, an object that is also an array).
 */
function meet(a: Facts, b: Facts): Facts {
  if (a.kind === "never" || b.kind === "never") return NEVER;
  if (a.kind === "any") return b;
  if (b.kind === "any") return a;
  if (a.kind === "union" || b.kind === "union") {
    const [union, other] = a.kind === "union" ? [a, b] : [b, a];
    if (union.kind !== "union") return NEVER;
    const members = union.members
      .map((member) => meet(member, other))
      .filter((member) => member.kind !== "never");
    if (members.length === 0) return NEVER;
    if (members.length > UNION_LIMIT) return ANY;
    return members.length === 1 ? members[0] : { kind: "union", members };
  }
  if (a.kind === "all" || b.kind === "all") {
    // Each member met with the other side: looser than the whole, which
    // is what an object that is also an array needs.
    const [all, other] = a.kind === "all" ? [a, b] : [b, a];
    if (all.kind !== "all") return NEVER;
    const members: Facts[] = [];
    for (const member of all.members) {
      const met = meet(member, other);
      if (met.kind === "never") return NEVER;
      if (met.kind === "all") members.push(...met.members);
      else members.push(met);
    }
    return { kind: "all", members };
  }
  if (a.kind === "units" || b.kind === "units") {
    const [set, other] = a.kind === "units" ? [a, b] : [b, a];
    if (set.kind !== "units") return NEVER;
    const values = set.values.filter((value) => admits(other, value));
    return values.length === 0 ? NEVER : { kind: "units", values };
  }
  // An array, and a File, are objects too: both kept.
  const objectLike = (facts: Facts): boolean =>
    facts.kind === "sequence" || facts.kind === "file";
  if (
    (a.kind === "object" && objectLike(b)) ||
    (b.kind === "object" && objectLike(a))
  )
    return { kind: "all", members: [a, b] };
  if (a.kind !== b.kind) return NEVER;
  switch (a.kind) {
    case "string": {
      if (b.kind !== "string") return NEVER;
      const other = b;
      const length = narrower(a.length, other.length);
      if (rangesDisjoint(length, {})) return NEVER;
      const pattern = a.pattern ?? other.pattern;
      const format = a.format ?? other.format;
      return {
        kind: "string",
        length,
        ...(pattern === undefined ? {} : { pattern }),
        ...(format === undefined ? {} : { format }),
      };
    }
    case "number": {
      if (b.kind !== "number") return NEVER;
      const other = b;
      const range = narrower(a.range, other.range);
      if (rangesDisjoint(range, {})) return NEVER;
      const step = a.step ?? other.step;
      return { kind: "number", range, ...(step === undefined ? {} : { step }) };
    }
    case "object": {
      if (b.kind !== "object") return NEVER;
      const other = b;
      const keys = new Map<string, readonly [Facts, boolean]>();
      const names = new Set([...a.keys.keys(), ...other.keys.keys()]);
      for (const name of names) {
        const mine = a.keys.get(name) ?? (a.index && [a.index, true]);
        const theirs =
          other.keys.get(name) ?? (other.index && [other.index, true]);
        const optional =
          (a.keys.get(name)?.[1] ?? true) &&
          (other.keys.get(name)?.[1] ?? true);
        const value =
          mine === undefined
            ? theirs![0]
            : theirs === undefined
              ? mine[0]
              : meet(mine[0], theirs[0]);
        if (value.kind === "never" && !optional) return NEVER;
        keys.set(name, [value, optional]);
      }
      const index =
        a.index === undefined
          ? other.index
          : other.index === undefined
            ? a.index
            : meet(a.index, other.index);
      return {
        kind: "object",
        keys,
        ...(index === undefined ? {} : { index }),
      };
    }
    case "sequence": {
      if (b.kind !== "sequence") return NEVER;
      const other = b;
      const length = narrower(sequenceLength(a), sequenceLength(other));
      if (rangesDisjoint(length, {})) return NEVER;
      const element = (
        facts: Extract<Facts, { kind: "sequence" }>,
        index: number,
      ): Facts | undefined =>
        index < facts.fixed.length ? facts.fixed[index] : facts.rest;
      const fixed: Facts[] = [];
      for (
        let index = 0;
        index < Math.max(a.fixed.length, other.fixed.length);
        index++
      ) {
        const mine = element(a, index);
        const theirs = element(other, index);
        const value =
          mine === undefined || theirs === undefined
            ? NEVER
            : meet(mine, theirs);
        if (value.kind === "never") {
          // A position it must fill admits nothing.
          if (index < (length.min ?? 0)) return NEVER;
          break;
        }
        fixed.push(value);
      }
      const rest =
        a.rest === undefined || other.rest === undefined
          ? undefined
          : meet(a.rest, other.rest);
      if (
        rest?.kind === "never" &&
        (length.min ?? 0) > Math.max(a.fixed.length, other.fixed.length)
      )
        return NEVER;
      return { kind: "sequence", fixed, rest, length };
    }
    default:
      // Two booleans, two undefineds, two files.
      return a;
  }
}

/** What all of `facts` admit together ({@link meet}, folded). */
function meetAll(facts: readonly Facts[]): Facts {
  return facts.reduce<Facts>((left, right) => meet(left, right), ANY);
}

/** Whether no value is admitted by all of `facts` together, as far as arktype checks while building their intersection. */
function disjointAll(facts: readonly Facts[]): boolean {
  return meetAll(facts).kind === "never";
}

/** Whether `facts` admits nothing by its own bounds (a minimum above its maximum), which arktype refuses too. */
function emptyByBounds(facts: Facts): boolean {
  switch (facts.kind) {
    case "string":
      return rangesDisjoint(facts.length, {});
    case "number":
      return rangesDisjoint(facts.range, {});
    case "sequence": {
      const length = sequenceLength(facts);
      if (rangesDisjoint(length, {})) return true;
      // A position it must fill that admits nothing.
      for (let index = 0; index < (length.min ?? 0); index++) {
        const element =
          index < facts.fixed.length ? facts.fixed[index] : facts.rest;
        if (element?.kind === "never") return true;
        if (index >= facts.fixed.length) break;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * The first two of `parts` no value satisfies together, described for a
 * warning; `undefined` when every pair may meet (as far as can be told).
 */
function disjointPair(
  parts: readonly Def[],
  defined: ReadonlyMap<string, Def>,
): string | undefined {
  if (parts.length < 2) return undefined;
  const facts = parts.map((part) => factsOf(part, defined));
  if (facts.some((item) => item.kind === "never"))
    return "an `allOf` with a member that admits nothing";
  return disjointAll(facts)
    ? "the members of this `allOf` together"
    : undefined;
}

/* ------------------------------------------------------------------------ */
/* JSON Schema to definitions.                                               */
/* ------------------------------------------------------------------------ */

/** One conversion: the document, the warning sink, how components are named, and the recursion guard. */
interface Walk {
  /** The document and the warning callback. */
  readonly context: SchemaContext;
  /** How a reference to a component's constant is written, by its identifier. */
  readonly reference: (id: string) => Def;
  /** The non-component pointers being inlined, outermost first. */
  readonly inlining: readonly string[];
  /** The components defined so far outside a cycle, by identifier: what an intersection is checked against. */
  readonly defined: ReadonlyMap<string, Def>;
}

/** A JSON Schema as an arktype definition. */
function convert(schema: DocValue | undefined, walk: Walk, at: string): Def {
  if (schema === true || schema === undefined) return UNKNOWN;
  if (schema === false) return keyword("never");
  if (!isRecord(schema)) {
    walk.context.warn(at, "not a JSON Schema; not checked");
    return UNKNOWN;
  }
  if (
    "not" in schema &&
    (schema.not === true ||
      (isRecord(schema.not) && Object.keys(schema.not).length === 0))
  )
    return keyword("never");
  const inexpressible = INEXPRESSIBLE.filter((name) => name in schema);
  if (inexpressible.length > 0) {
    walk.context.warn(
      at,
      `${inexpressible.map((name) => `\`${name}\``).join(", ")} cannot be checked; not checked`,
    );
    return UNKNOWN;
  }

  const parts: Def[] = [];
  if (typeof schema.$ref === "string") {
    parts.push(convertRef(schema.$ref, walk, at));
  } else if ("$ref" in schema) {
    walk.context.warn(at, "`$ref` is not a string; not checked");
    return UNKNOWN;
  }
  const composed =
    typeof schema.$ref === "string" ||
    Array.isArray(schema.allOf) ||
    Array.isArray(schema.oneOf) ||
    Array.isArray(schema.anyOf);
  const base = convertBase(schema, walk, at);
  // A bare `type: "object"` beside a composition says only "an object".
  if (base !== undefined && !(composed && isAnyObject(base))) parts.push(base);
  if (Array.isArray(schema.allOf)) {
    schema.allOf.forEach((member, index) => {
      parts.push(convert(member, walk, `${at} allOf[${index}]`));
    });
  }
  for (const name of ["oneOf", "anyOf"] as const) {
    const members = schema[name];
    if (Array.isArray(members))
      parts.push(
        unionOf(
          members.map((member, index) =>
            convert(member, walk, `${at} ${name}[${index}]`),
          ),
        ),
      );
  }
  // arktype refuses to build an intersection no value satisfies, and the
  // whole module would fail to load: such an `allOf` is written as never.
  const clash = disjointPair(parts, walk.defined);
  if (clash !== undefined) {
    walk.context.warn(
      at,
      `no value satisfies ${clash}; checked as \`never\` (arktype refuses the intersection)`,
    );
  }
  let def =
    clash === undefined
      ? intersectionOf(pruneUnions(parts, walk.defined))
      : keyword("never");
  if (clash === undefined && base !== undefined) {
    if (emptyByBounds(factsOf(base, walk.defined))) {
      walk.context.warn(
        at,
        "its bounds admit no value (a minimum above its maximum); checked as `never`",
      );
      def = keyword("never");
    }
  }
  if (schema.nullable === true && !isUnknown(def))
    def = unionOf([def, keyword("null")]);
  return def;
}

/**
 * `parts`, each union among them without the members no value of the
 * other parts can meet: the same intersection, with less for arktype to
 * reduce. (arktype 2 can refuse such a member inside a union where it
 * accepts it alone.)
 */
function pruneUnions(
  parts: readonly Def[],
  defined: ReadonlyMap<string, Def>,
): Def[] {
  if (parts.length < 2) return [...parts];
  const facts = parts.map((part) => factsOf(part, defined));
  return parts.map((part, index) => {
    if (part.kind !== "or") return part;
    const others = facts.filter((_, other) => other !== index);
    const kept = part.members.filter(
      (member) => !disjointAll([factsOf(member, defined), ...others]),
    );
    if (kept.length === part.members.length || kept.length === 0) return part;
    return kept.length === 1 ? kept[0] : { kind: "or", members: kept };
  });
}

/** Whether `def` is `{}`, what `{ type: "object" }` alone converts to. */
function isAnyObject(def: Def): boolean {
  return def.kind === "object" && def.members.length === 0;
}

/** A `$ref`: a component's constant (or alias), or the target inlined. */
function convertRef(ref: string, walk: Walk, at: string): Def {
  const component = componentOf(ref);
  if (component !== undefined) {
    const name = walk.context.componentType(component);
    if (name === undefined) {
      walk.context.warn(
        at,
        `\`$ref\` "${ref}" names no component; not checked`,
      );
      return UNKNOWN;
    }
    return walk.reference(name);
  }
  if (!ref.startsWith("#")) {
    walk.context.warn(
      at,
      `\`$ref\` "${ref}" points outside the document; not checked`,
    );
    return UNKNOWN;
  }
  if (walk.inlining.includes(ref)) {
    walk.context.warn(
      at,
      `\`$ref\` "${ref}" is recursive and not a component; not checked`,
    );
    return UNKNOWN;
  }
  const target = resolvePointer(walk.context.document, ref);
  if (target === undefined) {
    walk.context.warn(at, `\`$ref\` "${ref}" does not resolve; not checked`);
    return UNKNOWN;
  }
  return convert(
    target,
    { ...walk, inlining: [...walk.inlining, ref] },
    `${at} → ${ref}`,
  );
}

/** What the schema's own keywords say; `undefined` when they say nothing. */
function convertBase(
  schema: DocObject,
  walk: Walk,
  at: string,
): Def | undefined {
  if ("const" in schema) return valueSchema([schema.const ?? null], walk, at);
  if (Array.isArray(schema.enum)) return valueSchema(schema.enum, walk, at);
  const declared = schema.type;
  const types: string[] =
    typeof declared === "string"
      ? [declared]
      : Array.isArray(declared)
        ? declared.filter((item): item is string => typeof item === "string")
        : [];
  if (types.length === 0) {
    if (
      "properties" in schema ||
      "additionalProperties" in schema ||
      "patternProperties" in schema ||
      "required" in schema
    )
      return convertObject(schema, walk, at);
    if ("items" in schema || "prefixItems" in schema)
      return convertArray(schema, walk, at);
    return undefined;
  }
  return unionOf(
    types.map((name): Def => {
      switch (name) {
        case "string":
          return convertString(schema);
        case "number":
        case "integer":
          return convertNumber(schema, name, walk, at);
        case "boolean":
          return keyword("boolean");
        case "null":
          return keyword("null");
        case "object":
          return convertObject(schema, walk, at);
        case "array":
          return convertArray(schema, walk, at);
        default:
          walk.context.warn(
            at,
            `unknown \`type\` "${name}"; that member not checked`,
          );
          return UNKNOWN;
      }
    }),
  );
}

/** `const` or `enum` values: the primitives as one unit, anything else not checked. */
function valueSchema(values: readonly DocValue[], walk: Walk, at: string): Def {
  const primitives: (string | number | boolean | null)[] = [];
  let other = false;
  for (const value of values) {
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      if (!primitives.includes(value)) primitives.push(value);
    } else other = true;
  }
  if (other) {
    walk.context.warn(
      at,
      "a `const` or `enum` value that is an object or array is not checked",
    );
    return UNKNOWN;
  }
  if (primitives.length === 0) return keyword("never");
  return { kind: "unit", values: primitives };
}

/** The string formats checked, and their keywords (lenient where JSON Schema is). */
const FORMATS: Readonly<Record<string, string>> = {
  email: "string.email",
  uuid: "string.uuid",
  "date-time": "string.date.iso",
  date: "string.date.iso",
  uri: "string.url",
};

/** A string schema: its format, lengths and pattern. */
function convertString(schema: DocObject): Def {
  const format =
    typeof schema.format === "string" ? FORMATS[schema.format] : undefined;
  const [lower, upper] = lengths(
    isBound(schema.minLength) ? schema.minLength : undefined,
    isBound(schema.maxLength) ? schema.maxLength : undefined,
  );
  const sized = keyword(ranged(format ?? "string", lower, upper));
  // A format's own check stands for its pattern, as in the zod module.
  if (format === undefined && typeof schema.pattern === "string") {
    const regex = regexLiteral(schema.pattern);
    if (regex !== undefined) {
      const matched: Def = {
        kind: "regex",
        expr: regex,
        pattern: schema.pattern,
      };
      return lower === undefined && upper === undefined
        ? matched
        : intersectionOf([matched, sized]);
    }
  }
  return sized;
}

/** A number schema: integer or not, its range and `multipleOf`. */
function convertNumber(
  schema: DocObject,
  type: "number" | "integer",
  walk: Walk,
  at: string,
): Def {
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = schema;
  let base = type === "integer" ? "number.integer" : "number";
  const { multipleOf } = schema;
  if (typeof multipleOf === "number" && multipleOf > 0) {
    if (Number.isSafeInteger(multipleOf)) base += ` % ${multipleOf}`;
    else
      walk.context.warn(
        at,
        `\`multipleOf\` ${multipleOf} is not a whole number, which arktype cannot check; not checked`,
      );
  }
  // OpenAPI 3.0 writes an exclusive bound as a boolean beside the bound.
  const lowers: (readonly [number, boolean])[] = [];
  const uppers: (readonly [number, boolean])[] = [];
  if (isBound(minimum)) lowers.push([minimum, exclusiveMinimum === true]);
  if (isBound(exclusiveMinimum)) lowers.push([exclusiveMinimum, true]);
  if (isBound(maximum)) uppers.push([maximum, exclusiveMaximum === true]);
  if (isBound(exclusiveMaximum)) uppers.push([exclusiveMaximum, true]);
  // The strictest of each side, which holds every other.
  const strictest = (
    bounds: readonly (readonly [number, boolean])[],
    tighter: (a: number, b: number) => boolean,
  ): readonly [string, boolean] | undefined => {
    let best: readonly [number, boolean] | undefined;
    for (const bound of bounds)
      if (
        best === undefined ||
        tighter(bound[0], best[0]) ||
        (bound[0] === best[0] && bound[1])
      )
        best = bound;
    if (best === undefined) return undefined;
    const text = boundText(best[0]);
    if (text === undefined) {
      walk.context.warn(
        at,
        `the bound ${best[0]} cannot be written in arktype's syntax; not checked`,
      );
      return undefined;
    }
    return [text, best[1]];
  };
  return keyword(
    ranged(
      base,
      strictest(lowers, (a, b) => a > b),
      strictest(uppers, (a, b) => a < b),
    ),
  );
}

/** An object schema, loose: its properties (optional unless required), or a record of `additionalProperties`. */
function convertObject(schema: DocObject, walk: Walk, at: string): Def {
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  );
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const members: (readonly [string, Def, boolean])[] = Object.entries(
    properties,
  ).map(([name, child]) => [
    name,
    convert(child, walk, `${at}.${name}`),
    !required.has(name),
  ]);
  const additional = schema.additionalProperties;
  /** `additionalProperties`, converted on first use only (an unused one adds no warning). */
  let converted: Def | undefined;
  const additionalDef = (): Def | undefined =>
    additional === undefined || typeof additional === "boolean"
      ? undefined
      : (converted ??= convert(additional, walk, `${at} additionalProperties`));
  // A key outside `properties` is checked by `additionalProperties` (as the
  // types say; `patternProperties` is not checked, which is looser).
  const keyDef = (): Def => additionalDef() ?? UNKNOWN;
  const extra = [...required].filter(
    (name) => !Object.hasOwn(properties, name),
  );
  // `propertyNames` listing the names: those keys as members, required as
  // `required` says. Still a loose object, as every object here.
  const named = enumeratedKeys(schema.propertyNames, walk.context.document);
  if (named !== undefined) {
    for (const name of extra) members.push([name, keyDef(), false]);
    for (const name of named) {
      if (!Object.hasOwn(properties, name) && !required.has(name))
        members.push([name, keyDef(), true]);
    }
    return { kind: "object", members };
  }
  if (members.length === 0 && extra.length === 0) {
    const record = additionalDef();
    if (record !== undefined) return { kind: "record", value: record };
  }
  for (const name of extra) members.push([name, keyDef(), false]);
  return { kind: "object", members };
}

/** An array schema: an array, or a tuple from `prefixItems` (or 3.0's array-form `items`), with its lengths. */
function convertArray(schema: DocObject, walk: Walk, at: string): Def {
  const prefix = Array.isArray(schema.prefixItems)
    ? schema.prefixItems
    : Array.isArray(schema.items)
      ? schema.items
      : undefined;
  const items = Array.isArray(schema.items)
    ? schema.additionalItems
    : schema.items;
  const bounds = {
    ...(isBound(schema.minItems) ? { min: schema.minItems } : {}),
    ...(isBound(schema.maxItems) ? { max: schema.maxItems } : {}),
  };
  if (prefix !== undefined)
    return {
      kind: "tuple",
      elements: prefix.map((item, index) =>
        convert(item, walk, `${at}[${index}]`),
      ),
      rest: items === false ? undefined : convert(items, walk, `${at}[]`),
      ...bounds,
    };
  return { kind: "array", element: convert(items, walk, `${at}[]`), ...bounds };
}

/* ------------------------------------------------------------------------ */
/* Definitions to source.                                                    */
/* ------------------------------------------------------------------------ */

/**
 * A key arktype would read as syntax, escaped with a backslash: one ending
 * in `?`, `+`, `...`, or one in brackets; `undefined` for any other key.
 */
function escapedKey(name: string): string | undefined {
  if (name.endsWith("?")) return `${name.slice(0, -1)}\\?`;
  if (name === "+" || name === "..." || /^\[.*\]$/.test(name))
    return `\\${name}`;
  return undefined;
}

/**
 * One member of an object definition: its key and value. An optional key
 * takes a `?` after it, or, when escaped, after its value (`[def, "?"]`),
 * which both majors read the same way.
 */
function definitionMember(
  name: string,
  value: Expr,
  optional: boolean,
): readonly [string, Expr] {
  const escaped = escapedKey(name);
  if (escaped === undefined) return [optional ? `${name}?` : name, value];
  return [escaped, optional ? array(value, str("?")) : value];
}

/** An array literal. */
function array(...elements: readonly Expr[]): Expr {
  return { kind: "array", elements };
}

/** Folds `members` into nested two-operand tuple expressions: `[[a, "|", b], "|", c]`. */
function nest(operator: "|" | "&", members: readonly Expr[]): Expr {
  return members
    .slice(1)
    .reduce((left, right) => array(left, str(operator), right), members[0]);
}

/** A definition as a JavaScript value arktype reads. */
function written(def: Def): Expr {
  switch (def.kind) {
    case "string":
      return str(def.text);
    case "regex":
      return def.expr;
    case "ref":
      return def.alias
        ? str(def.name)
        : atom(def.name, def.name.length <= SHORT);
    case "object":
      return {
        kind: "object",
        members: def.members.map(([name, child, optional]) =>
          definitionMember(name, written(child), optional),
        ),
      };
    case "record":
      return { kind: "object", members: [["[string]", written(def.value)]] };
    case "unit":
      return array(str("==="), ...def.values.map(literal));
    case "or":
      return nest("|", def.members.map(written));
    case "and":
      return nest("&", def.members.map(written));
    case "array": {
      const [lower, upper] = lengths(def.min, def.max);
      const word = arrayWord(def.element);
      const items =
        word === undefined ? array(written(def.element), str("[]")) : str(word);
      if (lower === undefined && upper === undefined) return items;
      return array(items, str("&"), str(ranged("unknown[]", lower, upper)));
    }
    case "tuple": {
      const elements = def.elements.map(written);
      if (def.rest !== undefined) {
        const word = arrayWord(def.rest);
        elements.push(
          str("..."),
          word === undefined ? array(written(def.rest), str("[]")) : str(word),
        );
      }
      const tuple = array(...elements);
      const [lower, upper] = lengths(def.min, def.max);
      if (lower === undefined && upper === undefined) return tuple;
      return array(tuple, str("&"), str(ranged("unknown[]", lower, upper)));
    }
  }
}

/** A definition as a `Type`: a component's constant as it is, anything else `type.raw(…)`. */
function asType(def: Def): Expr {
  if (def.kind === "ref" && !def.alias)
    return atom(def.name, def.name.length <= SHORT);
  return call("type.raw", written(def));
}

/** A definition that may also be `undefined`, for a part that may be absent. */
function orUndefined(def: Def): Def {
  return isUnknown(def) ? def : unionOf([def, keyword("undefined")]);
}

/* ------------------------------------------------------------------------ */
/* Routes.                                                                   */
/* ------------------------------------------------------------------------ */

/** What {@link emitArktypeModule} needs of the document, already read by `generateRoutes`. */
export interface ArktypeModuleInput {
  /** The whole OpenAPI document. */
  readonly document: DocObject;
  /** Its `components.schemas` names, sorted. */
  readonly componentNames: readonly string[];
  /** The route keys, in the map's order. */
  readonly keys: readonly string[];
  /** Each key's operations (two when an optional param documents as two paths). */
  readonly operations: ReadonlyMap<string, readonly FoundOperation[]>;
  /** The documents' hash, for the header. */
  readonly hash: string;
  /** The import specifier of the route map module, for `Routes`. */
  readonly routesModule: string;
  /** The module `schemasFromArktype` is imported from, with `/arktype` appended. */
  readonly clientModule: string;
  /**
   * The AsyncAPI document's WebSocket channels (`./asyncapi`), written as
   * `channelSchemas`: each channel's message data schemas by side (`null`
   * for a message with no data). Default: none (no `channelSchemas`).
   */
  readonly channels?: readonly ParsedChannel[];
}

/** A request part's object of documented parameters; `undefined` when there are none. */
function parametersObject(
  parameters: readonly Parameter[],
  location: "query" | "header",
  walk: Walk,
  key: string,
): Def | undefined {
  const members: (readonly [string, Def, boolean])[] = [];
  const seen = new Set<string>();
  for (const param of parameters) {
    if (param.in !== location) continue;
    const name =
      location === "header"
        ? String(param.name).toLowerCase()
        : String(param.name);
    if (seen.has(name)) continue;
    seen.add(name);
    const at = `${key} ${location === "header" ? "headers" : "query"}.${name}`;
    // A header is checked as sent, a string (`./headers`).
    const def =
      location === "header"
        ? headerSchema(parameterSchemaOf(param), walk, at)
        : parameterSchema(param, walk, at);
    members.push([name, def, param.required !== true]);
  }
  return members.length === 0 ? undefined : { kind: "object", members };
}

/**
 * A header value's schema: a header crosses as a string, so a schema that
 * describes strings is checked as it is, and any other as `"string"`:
 * looser than the document, never stricter (`./headers`). A text event's
 * data is checked the same way.
 */
function headerSchema(
  schema: DocValue | undefined,
  walk: Walk,
  at: string,
): Def {
  return isStringSchema(walk.context.document, schema)
    ? convert(schema, walk, at)
    : keyword("string");
}

/** A parameter's schema: its `schema`, or its `content`'s; a string when neither is given. */
function parameterSchema(param: DocObject, walk: Walk, at: string): Def {
  if ("schema" in param) return convert(param.schema, walk, at);
  if (isRecord(param.content)) {
    const first = Object.values(param.content)[0];
    if (isRecord(first) && "schema" in first)
      return convert(first.schema, walk, at);
  }
  return keyword("string");
}

/**
 * One file field's schema: a `File`, or a list of them with its
 * `maxItems`. Its size and media types are not checked (arktype has no
 * keyword for either), which is warned when the document gives them.
 */
function fileSchema(file: FileField, walk: Walk, at: string): Def {
  if (file.maxBytes !== undefined || file.mediaTypes !== undefined)
    walk.context.warn(
      `${at}.${file.name}`,
      "a file's size and media types are not checked by the arktype module",
    );
  if (!file.multiple) return keyword("File");
  return {
    kind: "array",
    element: keyword("File"),
    ...(isBound(file.maxItems) ? { max: file.maxItems } : {}),
  };
}

/** One route's schemas: the object `schemasFromArktype` takes for its key; `undefined` when nothing is checked. */
function routeSchemas(
  key: string,
  found: readonly FoundOperation[],
  walk: Walk,
): Expr | undefined {
  const { operation, parameters } = found[0];
  const members: (readonly [string, Expr])[] = [];

  /* params: the key's own, typed from the documented path parameters. */
  const documented = new Map<string, DocObject>();
  for (const variant of found)
    for (const param of variant.parameters)
      if (param.in === "path" && !documented.has(String(param.name)))
        documented.set(String(param.name), param);
  const params: (readonly [string, Def, boolean])[] = [];
  const named = new Set<string>();
  for (const info of pathParams(key.slice(key.indexOf(" ") + 1))) {
    if (named.has(info.name)) continue;
    named.add(info.name);
    const param = documented.get(info.name);
    const def: Def = info.wildcard
      ? { kind: "array", element: keyword("string") }
      : param === undefined
        ? keyword("string")
        : parameterSchema(param, walk, `${key} params.${info.name}`);
    params.push([info.name, def, info.optional]);
  }
  if (params.length > 0)
    members.push(["params", asType({ kind: "object", members: params })]);

  const query = parametersObject(parameters, "query", walk, key);
  if (query !== undefined) members.push(["query", asType(query)]);
  const headers = parametersObject(parameters, "header", walk, key);
  if (headers !== undefined) members.push(["headers", asType(headers)]);

  /* body: a JSON body or a form's fields; files: a multipart body's. */
  let body: DocValue | undefined = operation.requestBody;
  if (isRecord(body) && typeof body.$ref === "string")
    body = resolvePointer(walk.context.document, body.$ref);
  if (isRecord(body) && isRecord(body.content)) {
    const media = Object.entries(body.content);
    const forms = new Set(["json", "multipart", "form"]);
    if (
      media.length > 0 &&
      media.every(([type]) => forms.has(mediaKind(type)))
    ) {
      const schemas: Def[] = [];
      const files = new Map<string, readonly [Def, boolean]>();
      let fieldless = false;
      for (const [type, entry] of media) {
        const schema =
          isRecord(entry) && "schema" in entry ? entry.schema : undefined;
        if (mediaKind(type) !== "multipart") {
          schemas.push(
            schema === undefined
              ? UNKNOWN
              : convert(schema, walk, `${key} body`),
          );
          continue;
        }
        if (schema === undefined) {
          schemas.push(UNKNOWN);
          continue;
        }
        const split = splitMultipart(
          schema,
          isRecord(entry) ? entry.encoding : undefined,
          walk.context,
        );
        if (split.fields === undefined) fieldless = true;
        else schemas.push(convert(split.fields, walk, `${key} body`));
        for (const file of split.files)
          if (!files.has(file.name))
            files.set(file.name, [
              fileSchema(file, walk, `${key} files`),
              !file.required,
            ]);
      }
      if (schemas.length > 0) {
        const def = unionOf(schemas);
        members.push([
          "body",
          asType(body.required === true && !fieldless ? def : orUndefined(def)),
        ]);
      }
      if (files.size > 0)
        members.push([
          "files",
          asType({
            kind: "object",
            members: [...files].map(([name, [def, optional]]) => [
              name,
              def,
              optional,
            ]),
          }),
        ]);
    }
  }

  /* responses: by numeric status, JSON or text bodies, or none. */
  const raw = isRecord(operation.responses) ? operation.responses : {};
  const responses: (readonly [number, Expr])[] = [];
  const responseMedia: (readonly [number, Expr])[] = [];
  let events: (readonly [string, Expr])[] | undefined;
  for (const status of Object.keys(raw)
    .filter((code) => /^[1-5]\d\d$/.test(code))
    .map(Number)
    .sort((a, b) => a - b)) {
    let response = raw[String(status)];
    if (isRecord(response) && typeof response.$ref === "string")
      response = resolvePointer(walk.context.document, response.$ref);
    if (!isRecord(response)) continue;
    const content = isRecord(response.content) ? response.content : {};
    const media = Object.entries(content);
    if (media.length === 0) {
      responses.push([status, atom("null", true)]);
      continue;
    }
    if (media.length === 1) {
      const [type, entry] = media[0];
      const schema = isRecord(entry) ? entry.schema : undefined;
      const framing = framingOf(type, schema);
      if (framing !== undefined) {
        // A streamed status: an NDJSON line's schema (the client checks
        // each line with it); a raw stream has nothing to check.
        if (framing === "ndjson" && schema !== undefined)
          responses.push([
            status,
            asType(convert(schema, walk, `${key} response ${status}`)),
          ]);
        continue;
      }
    }
    const kinds = new Set(media.map(([type]) => mediaKind(type)));
    const sse = media.some(
      ([, entry]) =>
        isRecord(entry) &&
        isRecord(entry.schema) &&
        "x-sse-events" in entry.schema,
    );
    if (sse) {
      // An event stream's events: each event's data schema by name, `null`
      // for one that carries none; the first 2xx stream's.
      const eventsSchema = media
        .map(([, entry]) => (isRecord(entry) ? entry.schema : undefined))
        .find(
          (schema): schema is DocObject =>
            isRecord(schema) && isRecord(schema["x-sse-events"]),
        )?.["x-sse-events"];
      const declared = isRecord(eventsSchema) ? eventsSchema : undefined;
      // Under `x-sse-data: "text"` an event's data arrives as text, so it
      // is checked as a header is.
      const text = media.some(
        ([, entry]) =>
          isRecord(entry) &&
          isRecord(entry.schema) &&
          entry.schema["x-sse-data"] === "text",
      );
      if (events === undefined && declared !== undefined && status < 300)
        events = Object.keys(declared)
          .sort()
          .map((name) => {
            const at = `${key} response ${status} event "${name}"`;
            return [
              name,
              declared[name] === null
                ? atom("null", true)
                : asType(
                    text
                      ? headerSchema(declared[name], walk, at)
                      : convert(declared[name], walk, at),
                  ),
            ];
          });
      continue;
    }
    if (kinds.size !== 1) {
      // Bodies of several kinds: a schema per media type, by its
      // lower-case name without parameters, the one the client picks by the
      // response's `Content-Type`; a binary or form body is left out.
      const byType = new Map<string, Def[]>();
      for (const [declared, entry] of media) {
        const type = declared.split(";")[0].trim().toLowerCase();
        const kind = mediaKind(type);
        if (kind !== "json" && kind !== "text") continue;
        const expr =
          kind === "text"
            ? keyword("string")
            : isRecord(entry) && "schema" in entry
              ? convert(entry.schema, walk, `${key} response ${status} ${type}`)
              : UNKNOWN;
        byType.set(type, [...(byType.get(type) ?? []), expr]);
      }
      if (byType.size > 0)
        responseMedia.push([
          status,
          {
            kind: "object",
            members: [...byType].map(([type, exprs]) => [
              type,
              asType(exprs.length === 1 ? exprs[0] : unionOf(exprs)),
            ]),
          },
        ]);
      continue;
    }
    if (kinds.has("text")) responses.push([status, asType(keyword("string"))]);
    else if (kinds.has("json"))
      responses.push([
        status,
        asType(
          unionOf(
            media.map(([, entry]) =>
              isRecord(entry) && "schema" in entry
                ? convert(entry.schema, walk, `${key} response ${status}`)
                : UNKNOWN,
            ),
          ),
        ),
      ]);
  }
  if (responses.length > 0)
    members.push(["responses", { kind: "object", members: responses }]);
  if (responseMedia.length > 0)
    members.push(["responseMedia", { kind: "object", members: responseMedia }]);
  if (events !== undefined && events.length > 0)
    members.push(["events", { kind: "object", members: events }]);

  /* responseHeaders: by numeric status, the headers it declares. */
  const responseHeaders: (readonly [number, Expr])[] = [];
  for (const status of Object.keys(raw)
    .filter((code) => /^[1-5]\d\d$/.test(code))
    .map(Number)
    .sort((a, b) => a - b)) {
    const declared = declaredHeaders(
      walk.context.document,
      raw[String(status)],
    );
    if (declared.length === 0) continue;
    responseHeaders.push([
      status,
      asType({
        kind: "object",
        members: declared.map((header) => [
          header.name,
          headerSchema(
            header.schema,
            walk,
            `${key} response ${status} headers.${header.name}`,
          ),
          !header.required,
        ]),
      }),
    ]);
  }
  if (responseHeaders.length > 0)
    members.push([
      "responseHeaders",
      { kind: "object", members: responseHeaders },
    ]);

  return members.length === 0 ? undefined : { kind: "object", members };
}

/* ------------------------------------------------------------------------ */
/* The module.                                                               */
/* ------------------------------------------------------------------------ */

/** The header line naming the arktype versions the plain module runs on. */
const ARKTYPE_RANGE_LINE = "Written for arktype 2 or 3.";

/**
 * The plain module's header, rewritten for the module `@ark/aot` compiled
 * from it: it names the two versions, so a module compiled with others
 * differs and `--check` reports it stale.
 *
 * @throws Error when `code` is not a plain module this file wrote.
 */
export function precompiledHeader(
  code: string,
  versions: {
    /** `@ark/aot`'s version. */
    readonly aot: string;
    /** arktype's, the one `@ark/aot` pins. */
    readonly arktype: string;
  },
): string {
  const line = ` * ${ARKTYPE_RANGE_LINE}\n`;
  if (!code.includes(line))
    throw new Error("not a module `bun-client generate --arktype` wrote");
  return code.replace(
    line,
    [
      `Precompiled by @ark/aot ${versions.aot} for arktype ${versions.arktype}, the`,
      "only arktype it runs on: `--check` reports it stale when either version",
      "changes. Keep it out of the formatter's files, which would change it.",
    ]
      .map((text) => ` * ${text}\n`)
      .join(""),
  );
}

/** Names the arktype module itself uses, which a component's constant must not take. */
function arktypeReserved(): ReadonlySet<string> {
  return new Set([
    ...RESERVED,
    "type",
    "scope",
    "schemas",
    "schemasFromArktype",
    "channelSchemas",
  ]);
}

/**
 * The components in groups to define together, each group after the
 * groups it refers to: Tarjan's strongly connected components, which come
 * out in that order. A group of one that does not refer to itself is an
 * ordinary constant; any other is a cycle, defined in a scope.
 */
function componentGroups(
  names: readonly string[],
  edges: ReadonlyMap<string, readonly string[]>,
): { readonly members: readonly string[]; readonly cyclic: boolean }[] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const groups: { members: string[]; cyclic: boolean }[] = [];
  let counter = 0;
  const visit = (name: string): void => {
    index.set(name, counter);
    low.set(name, counter);
    counter++;
    stack.push(name);
    onStack.add(name);
    for (const target of edges.get(name) ?? []) {
      if (!index.has(target)) {
        visit(target);
        low.set(name, Math.min(low.get(name)!, low.get(target)!));
      } else if (onStack.has(target))
        low.set(name, Math.min(low.get(name)!, index.get(target)!));
    }
    if (low.get(name) === index.get(name)) {
      const members: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        members.push(member);
      } while (member !== name);
      members.reverse();
      groups.push({
        members,
        cyclic: members.length > 1 || (edges.get(name) ?? []).includes(name),
      });
    }
  };
  for (const name of names) if (!index.has(name)) visit(name);
  return groups;
}

/**
 * Writes the arktype module for a document `generateRoutes` has read.
 *
 * @returns The module's source, formatted, ending in a newline, and what it
 *   could not check, in the order found.
 */
export function emitArktypeModule(input: ArktypeModuleInput): {
  code: string;
  warnings: Warning[];
} {
  const warnings: Warning[] = [];
  const reserved = arktypeReserved();
  const identifiers = componentIdentifiers(input.componentNames, reserved);
  const context: SchemaContext = {
    document: input.document,
    componentType: (name) => identifiers.get(name),
    warn: (at, message) => warnings.push({ at, message }),
  };
  const components = isRecord(input.document.components)
    ? input.document.components
    : {};
  const componentSchemas = isRecord(components.schemas)
    ? components.schemas
    : {};

  const edges = new Map<string, readonly string[]>();
  for (const name of input.componentNames)
    edges.set(
      name,
      referencedComponents(componentSchemas[name], input.document).filter(
        (target) => Object.hasOwn(componentSchemas, target),
      ),
    );
  const groups = componentGroups(input.componentNames, edges);

  const taken = new Set([...identifiers.values(), ...reserved]);
  /** A fresh identifier starting with `stem`. */
  const fresh = (stem: string): string => {
    let id = stem;
    for (let n = 2; taken.has(id); n++) id = `${stem}${n}`;
    taken.add(id);
    return id;
  };
  const directly = (id: string): Def => ({
    kind: "ref",
    name: id,
    alias: false,
  });
  const declarations: Doc[] = [];
  /** The components defined so far outside a cycle, by identifier. */
  const defined = new Map<string, Def>();
  let cycles = 0;
  for (const { members, cyclic } of groups) {
    if (!cyclic) {
      const name = members[0];
      const own = identifiers.get(name)!;
      const def = convert(
        componentSchemas[name],
        { context, reference: directly, inlining: [], defined },
        `components.schemas.${name}`,
      );
      defined.set(own, def);
      declarations.push([
        assignment(`export const ${own} =`, "", asType(def), false),
        ";",
      ]);
      continue;
    }
    // A cycle: its members defined together in a scope, each under an
    // alias (`Name_`) its own members refer to it by.
    const inCycle = new Set(members.map((name) => identifiers.get(name)!));
    const alias = (id: string): string => `${id}_`;
    const reference = (id: string): Def =>
      inCycle.has(id)
        ? { kind: "ref", name: alias(id), alias: true }
        : directly(id);
    cycles++;
    const scopeName = fresh(`cycle${cycles}`);
    // Twice: first to learn what each member admits (its warnings
    // dropped), so the second can check the intersections that refer
    // back into the cycle.
    const quiet: SchemaContext = { ...context, warn: () => {} };
    for (const pass of [quiet, context]) {
      for (const name of members) {
        const own = identifiers.get(name)!;
        const def = convert(
          componentSchemas[name],
          { context: pass, reference, inlining: [], defined },
          `components.schemas.${name}`,
        );
        defined.set(`alias:${alias(own)}`, def);
        defined.set(own, def);
      }
    }
    const definitions: Expr = {
      kind: "object",
      members: members.map((name) => {
        const own = identifiers.get(name)!;
        return [alias(own), written(defined.get(own)!)];
      }),
    };
    declarations.push([
      `const ${scopeName} = scope`,
      printArguments([definitions]),
      ".export();",
    ]);
    for (const name of members) {
      const own = identifiers.get(name)!;
      declarations.push([
        assignment(
          `export const ${own} =`,
          "",
          atom(`${scopeName}.${alias(own)}`, false),
          false,
        ),
        ";",
      ]);
    }
  }

  const routes: (readonly [string, Expr])[] = [];
  for (const key of input.keys) {
    const expr = routeSchemas(key, input.operations.get(key)!, {
      context,
      reference: directly,
      inlining: [],
      defined,
    });
    if (expr !== undefined) routes.push([key, expr]);
  }

  const channelMembers: (readonly [string, Expr])[] = [];
  for (const channel of input.channels ?? []) {
    const walk: Walk = { context, reference: directly, inlining: [], defined };
    const side = (list: ParsedChannel["sends"]): Expr => ({
      kind: "object",
      members: list.map(([type, data]) => [
        type,
        data === null
          ? atom("null", true)
          : asType(
              convert(data, walk, `channel ${channel.key} message "${type}"`),
            ),
      ]),
    });
    const members: (readonly [string, Expr])[] = [];
    if (channel.receives.length > 0)
      members.push(["receives", side(channel.receives)]);
    if (channel.sends.length > 0) members.push(["sends", side(channel.sends)]);
    channelMembers.push([channel.key, { kind: "object", members }]);
  }

  const header = [
    "Generated by `bun-client generate --arktype` (@bunnery/client) from",
    "an OpenAPI document: the runtime schemas the client validates with, loaded",
    `lazily: \`createClient<Routes>({ schemas: () => import("<this module>") })\`.`,
    "Do not edit; regenerate it, and run the same command with `--check` in CI.",
    "",
    ARKTYPE_RANGE_LINE,
    "",
    `typesHash: ${input.hash}`,
    ...(warnings.length === 0
      ? []
      : [
          "",
          "Not checked:",
          ...warnings.map((warning) => `- ${warning.at}: ${warning.message}`),
        ]),
  ].join("\n");

  const schemasDoc: Doc = [
    "export const schemas = schemasFromArktype<Routes>",
    printArguments([{ kind: "object", members: routes }]),
    ";",
  ];
  const imports = cycles > 0 ? "{ scope, type }" : "{ type }";
  const module: Doc = join(
    [hardline, hardline],
    [
      [
        jsDoc(header),
        hardline,
        `import { schemasFromArktype } from ${quote(`${input.clientModule}/arktype`)};`,
        hardline,
        `import ${imports} from "arktype";`,
        hardline,
        `import type { Routes } from ${quote(input.routesModule)};`,
      ],
      ...declarations,
      schemasDoc,
      ...(channelMembers.length === 0
        ? []
        : [
            [
              jsDoc(
                "The WebSocket channels' message schemas, by path and side, which\n`channel()` reads through the client's `schemas` source.",
              ),
              hardline,
              "export const channelSchemas = ",
              printExpr({ kind: "object", members: channelMembers }),
              ";",
            ],
          ]),
    ],
  );
  return { code: `${printDoc(module)}\n`, warnings };
}
