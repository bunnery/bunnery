/**
 * The generator's TypeScript: a small type model ({@link TsType}) and its
 * printing as Prettier prints the same source (`./doc`), so a generated file
 * is formatted as it is written.
 *
 * Every object type prints expanded, one member per line, which Prettier
 * keeps (it never collapses an object written over several lines). The
 * layouts of unions, intersections, arrays, tuples and type arguments follow
 * Prettier's TypeScript printer; `__tests__/codegen/format.test.ts` runs
 * `bun fmt --check` over every golden file to hold them to it.
 */
import type { Doc } from "./doc";
import {
  align,
  fluid,
  group,
  hardline,
  ifBreak,
  indent,
  join,
  line,
  softline,
} from "./doc";

/** One member of an object type. */
export interface TsMember {
  /** The property name (a status is a number). */
  readonly name: string | number;
  /** `true` for `name?:`. */
  readonly optional: boolean;
  /** The property's type. */
  readonly type: TsType;
  /** A JSDoc comment printed above the member. Default: none. */
  readonly doc?: string;
}

/** A TypeScript type, as the generator emits one. */
export type TsType =
  | {
      /** A keyword type. */
      readonly kind: "keyword";
      /** The keyword. */
      readonly name:
        "string" | "number" | "boolean" | "null" | "undefined" | "never";
    }
  | {
      /** A literal type. */
      readonly kind: "literal";
      /** The literal's value. */
      readonly value: string | number | boolean;
    }
  | {
      /** A named type, with type arguments or none. */
      readonly kind: "ref";
      /** The name. */
      readonly name: string;
      /** Type arguments. Default: none. */
      readonly args?: readonly TsType[];
    }
  | {
      /** An object type. */
      readonly kind: "object";
      /** Its named members, in order. */
      readonly members: readonly TsMember[];
      /** An index signature's value type (`[key: string]: T`). Default: none. */
      readonly index?: TsType;
    }
  | {
      /** `T[]`. */
      readonly kind: "array";
      /** The element type. */
      readonly element: TsType;
    }
  | {
      /** A tuple, `[A, B, ...C[]]`. */
      readonly kind: "tuple";
      /** The fixed elements. */
      readonly elements: readonly TsType[];
      /** The rest element's item type. Default: none (a closed tuple). */
      readonly rest?: TsType;
    }
  | {
      /** `A | B`. */
      readonly kind: "union";
      /** The members, flattened (never a union). */
      readonly members: readonly TsType[];
    }
  | {
      /** `A & B`. */
      readonly kind: "intersection";
      /** The members, flattened (never an intersection). */
      readonly members: readonly TsType[];
    };

/** A keyword type. */
export function keyword(
  name: Extract<TsType, { kind: "keyword" }>["name"],
): TsType {
  return { kind: "keyword", name };
}

/**
 * `JsonValue`: what a schema that says nothing of its value describes (`{}`,
 * `true`, a missing schema), since every body and message the generated
 * module types is JSON. The module declares it, unexported, when it uses it
 * ({@link jsonDeclarations}).
 */
export const JSON_VALUE: TsType = { kind: "ref", name: "JsonValue" };

/** `JsonObject`: what `{ type: "object" }` alone describes; declared beside {@link JSON_VALUE}. */
export const JSON_OBJECT: TsType = { kind: "ref", name: "JsonObject" };

/**
 * `JsonMember`: with `undefined`, an index signature's value beside named
 * members, when the schema lets any other member be any JSON value. Its
 * objects admit absent (`undefined`) members, which `JsonValue`'s do not, so
 * that every named member's type fits beside it, as TypeScript requires;
 * declared beside {@link JSON_VALUE}.
 */
export const JSON_MEMBER: TsType = { kind: "ref", name: "JsonMember" };

/** `Record<never, never>`: the route map's "no keys". */
export const NO_KEYS: TsType = {
  kind: "ref",
  name: "Record",
  args: [keyword("never"), keyword("never")],
};

/** Whether `type` is `JsonValue`. */
export function isJsonValue(type: TsType): boolean {
  return type.kind === "ref" && type.name === "JsonValue";
}

/**
 * Whether TypeScript assigns every value of `type` to `JsonValue`, so that
 * {@link JSON_VALUE} covers it in a union and the member can go. That is
 * narrower than "describes JSON": an optional member's `undefined` does not
 * fit `JsonValue`, and a component's type may be an interface, which has no
 * index signature, so neither is absorbed.
 */
function fitsJson(type: TsType): boolean {
  switch (type.kind) {
    case "keyword":
      return type.name !== "undefined";
    case "literal":
      return true;
    case "ref":
      return (
        type.name === "JsonValue" ||
        type.name === "JsonObject" ||
        (type.name === "Record" &&
          type.args?.length === 2 &&
          fitsJson(type.args[1]))
      );
    case "object":
      return (
        type.members.every(
          (member) => !member.optional && fitsJson(member.type),
        ) &&
        (type.index === undefined || fitsJson(type.index))
      );
    case "array":
      return fitsJson(type.element);
    case "tuple":
      return (
        type.elements.every((element) => fitsJson(element)) &&
        (type.rest === undefined || fitsJson(type.rest))
      );
    case "union":
      return type.members.every((member) => fitsJson(member));
    case "intersection":
      return false;
  }
}

/**
 * Whether TypeScript assigns every value of `type` to `JsonMember |
 * undefined`, the index signature's value: any JSON shape, optional members
 * included, but not a component's type, which may be an interface (no index
 * signature), nor a `Blob`. `undefined` fits as a member's value, not as an
 * array's element.
 */
export function fitsJsonMember(
  type: TsType,
  position: "member" | "element" = "member",
): boolean {
  switch (type.kind) {
    case "keyword":
      return type.name !== "undefined" || position === "member";
    case "literal":
      return true;
    case "ref":
      return (
        type.name === "JsonValue" ||
        type.name === "JsonObject" ||
        type.name === "JsonMember" ||
        (type.name === "Record" &&
          type.args?.length === 2 &&
          fitsJsonMember(type.args[1]))
      );
    case "object":
      return (
        type.members.every((member) => fitsJsonMember(member.type)) &&
        (type.index === undefined || fitsJsonMember(type.index))
      );
    case "array":
      return fitsJsonMember(type.element, "element");
    case "tuple":
      return (
        type.elements.every((element) => fitsJsonMember(element, "element")) &&
        (type.rest === undefined || fitsJsonMember(type.rest, "element"))
      );
    case "union":
      return type.members.every((member) => fitsJsonMember(member, position));
    case "intersection":
      return false;
  }
}

/** A stable identity for a type, to drop duplicate union members. */
function typeKey(type: TsType): string {
  return JSON.stringify(type);
}

/**
 * A union of `members`: nested unions flattened, `never` dropped, duplicates
 * dropped, `JsonValue` absorbing every member TypeScript assigns to it (what
 * it does not, `undefined`, a `Blob` or a component's type, stays beside
 * it); one member is itself.
 */
export function union(members: readonly TsType[]): TsType {
  const flat = members.flatMap((member) =>
    member.kind === "union" ? member.members : [member],
  );
  const json = flat.some((item) => isJsonValue(item));
  const out: TsType[] = [];
  const seen = new Set<string>();
  for (const item of flat) {
    if (item.kind === "keyword" && item.name === "never") continue;
    if (json && !isJsonValue(item) && fitsJson(item)) continue;
    const key = typeKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  if (out.length === 0) return keyword("never");
  if (out.length === 1) return out[0];
  return { kind: "union", members: out };
}

/**
 * An intersection of `members`, flattened; `JsonValue` members dropped (the
 * others are JSON already); one member is itself, and none is `JsonValue`.
 */
export function intersection(members: readonly TsType[]): TsType {
  const out: TsType[] = [];
  for (const member of members) {
    for (const item of member.kind === "intersection"
      ? member.members
      : [member]) {
      if (isJsonValue(item)) continue;
      out.push(item);
    }
  }
  if (out.length === 0) return JSON_VALUE;
  if (out.length === 1) return out[0];
  return { kind: "intersection", members: out };
}

/** Whether `type` names `name` anywhere inside it. */
export function refersTo(type: TsType, name: string): boolean {
  switch (type.kind) {
    case "keyword":
    case "literal":
      return false;
    case "ref":
      return (
        type.name === name ||
        (type.args ?? []).some((arg) => refersTo(arg, name))
      );
    case "object":
      return (
        type.members.some((member) => refersTo(member.type, name)) ||
        (type.index !== undefined && refersTo(type.index, name))
      );
    case "array":
      return refersTo(type.element, name);
    case "tuple":
      return (
        type.elements.some((element) => refersTo(element, name)) ||
        (type.rest !== undefined && refersTo(type.rest, name))
      );
    case "union":
    case "intersection":
      return type.members.some((member) => refersTo(member, name));
  }
}

/**
 * A string literal as Prettier writes it: double quotes, unless the text
 * holds more double quotes than single ones.
 */
export function quote(text: string): string {
  const doubles = (text.match(/"/g) ?? []).length;
  const singles = (text.match(/'/g) ?? []).length;
  const json = JSON.stringify(text);
  if (doubles <= singles) return json;
  // JSON.stringify escaped every `"`; in single quotes they need none, and
  // a `'` needs one.
  return `'${json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
}

/** A property name as written: bare when it is a plain identifier or a number, else quoted. */
export function propertyKey(name: string | number): string {
  if (typeof name === "number") return String(name);
  return /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(name)
    ? name
    : quote(name);
}

/** A JSDoc comment for `text`, one line when it is one, as lines otherwise. */
export function jsDoc(text: string): Doc {
  const lines = text
    .replaceAll("*/", "*\\/")
    .split(/\r\n|\r|\n/)
    .map((part) => part.trimEnd());
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  while (lines.length > 0 && lines[0] === "") lines.shift();
  if (lines.length === 0) return [];
  if (lines.length === 1) return `/** ${lines[0]} */`;
  return join(hardline, [
    "/**",
    ...lines.map((part) => (part === "" ? " *" : ` * ${part}`)),
    " */",
  ]);
}

/** Where a type is printed: what Prettier's layout decisions read off the parent. */
type Position =
  "plain" | "array" | "typeArgument" | "tuple" | "intersection" | "union";

/** `true` for an object type (Prettier's `isObjectType`). */
function isObject(type: TsType): boolean {
  return type.kind === "object";
}

/**
 * Prettier's `shouldHugType`: an object type, or a union of exactly one
 * object type and `null`s, prints hugging its parent's brackets.
 */
function shouldHug(type: TsType): boolean {
  if (isObject(type)) return true;
  if (type.kind !== "union") return false;
  const nulls = type.members.filter(
    (member) => member.kind === "keyword" && member.name === "null",
  ).length;
  return (
    type.members.length - 1 === nulls &&
    type.members.some((member) => isObject(member) || member.kind === "ref")
  );
}

/** An object type's members, one per line. */
function printObject(type: Extract<TsType, { kind: "object" }>): Doc {
  const members: Doc[] = type.members.map((member) => [
    member.doc === undefined ? [] : [jsDoc(member.doc), hardline],
    propertyKey(member.name),
    member.optional ? "?" : "",
    ": ",
    printType(member.type),
    ";",
  ]);
  if (type.index !== undefined)
    members.push([
      "[",
      group([indent([softline, "key: string"]), softline]),
      "]: ",
      printType(type.index),
      ";",
    ]);
  if (members.length === 0) return "{}";
  return group([
    "{",
    indent([hardline, join(hardline, members)]),
    hardline,
    "}",
  ]);
}

/**
 * A union, laid out as Prettier lays one out: on the line when it fits;
 * else, where it can move (a property's value, a type alias, an array's
 * parentheses), flat on the next line when it fits there; else one member
 * per line, each led by `| `. An intersection member is parenthesized.
 */
function printUnion(
  type: Extract<TsType, { kind: "union" }>,
  position: Position,
): Doc {
  const parenthesized = position === "array" || position === "intersection";
  if (shouldHug(type)) {
    const hugged = join(
      " | ",
      type.members.map((member) => printType(member, "union")),
    );
    return parenthesized ? ["(", hugged, ")"] : hugged;
  }
  const inner = group([
    ifBreak("| "),
    join(
      [line, "| "],
      type.members.map((member) => align(2, printType(member, "union"))),
    ),
  ]);
  if (parenthesized)
    return group(["(", indent([softline, inner]), softline, ")"]);
  if (position === "tuple")
    return group([
      indent([ifBreak(["(", softline]), inner]),
      softline,
      ifBreak(")"),
    ]);
  if (position === "typeArgument") return inner;
  return group(indent([softline, inner]));
}

/** An intersection, laid out as Prettier's `printIntersectionType` does. */
function printIntersection(
  type: Extract<TsType, { kind: "intersection" }>,
): Doc {
  const parts: Doc[] = [];
  let wasIndented = false;
  type.members.forEach((member, index) => {
    const printed = printType(member, "intersection");
    if (index === 0) {
      parts.push(printed);
      return;
    }
    const previous = type.members[index - 1];
    if (!isObject(previous) && !isObject(member)) {
      parts.push(indent([" &", line, printed]));
    } else if (isObject(previous) && isObject(member)) {
      parts.push([" & ", wasIndented ? indent(printed) : printed]);
    } else {
      if (index > 1) wasIndented = true;
      parts.push(" & ", index > 1 ? indent(printed) : printed);
    }
  });
  return group(parts);
}

/** Type arguments, `<A, B>`; one hugging argument stays on the line. */
function printArguments(args: readonly TsType[]): Doc {
  if (args.length === 1 && shouldHug(args[0]))
    return ["<", printType(args[0], "typeArgument"), ">"];
  return group([
    "<",
    indent([
      softline,
      join(
        [",", line],
        args.map((arg) => printType(arg, "typeArgument")),
      ),
    ]),
    softline,
    ">",
  ]);
}

/** A type as Prettier prints it in `position`. */
export function printType(type: TsType, position: Position = "plain"): Doc {
  switch (type.kind) {
    case "keyword":
      return type.name;
    case "literal":
      return typeof type.value === "string"
        ? quote(type.value)
        : String(type.value);
    case "ref":
      return type.args === undefined || type.args.length === 0
        ? type.name
        : [type.name, printArguments(type.args)];
    case "object":
      return printObject(type);
    case "array": {
      return [printType(type.element, "array"), "[]"];
    }
    case "tuple": {
      const count = type.elements.length + (type.rest === undefined ? 0 : 1);
      const elements: Doc[] = type.elements.map((element) =>
        printType(element, count > 1 ? "tuple" : "typeArgument"),
      );
      if (type.rest !== undefined)
        elements.push([
          "...",
          printType({ kind: "array", element: type.rest }),
        ]);
      if (elements.length === 0) return "[]";
      return group([
        "[",
        indent([softline, join([",", line], elements)]),
        ifBreak(","),
        softline,
        "]",
      ]);
    }
    case "union":
      return printUnion(type, position);
    case "intersection": {
      const printed = printIntersection(type);
      return position === "array" || position === "union"
        ? ["(", printed, ")"]
        : printed;
    }
  }
}

/**
 * `export type Name = <type>;`, in Prettier's "fluid" assignment layout: the
 * type stays on the line while its first line fits (a union that breaks
 * starts with a line of its own).
 */
export function printTypeAlias(
  name: string,
  type: TsType,
  exported = true,
): Doc {
  return group([
    `${exported ? "export " : ""}type ${name} =`,
    fluid(printType(type)),
    ";",
  ]);
}

/**
 * The module's own declarations of the JSON types, for the ones `types` refer
 * to ({@link JSON_VALUE}, {@link JSON_OBJECT}, {@link JSON_MEMBER}): unexported, so two generated
 * modules re-exported from one barrel do not clash, and absent when unused.
 */
export function jsonDeclarations(types: readonly TsType[]): Doc[] {
  const object = types.some((type) => refersTo(type, "JsonObject"));
  const value = object || types.some((type) => refersTo(type, "JsonValue"));
  const member = types.some((type) => refersTo(type, "JsonMember"));
  const out: Doc[] = [];
  if (value)
    out.push([
      jsDoc(
        "Any JSON value: what a schema that says nothing of its value describes.",
      ),
      hardline,
      printTypeAlias(
        "JsonValue",
        {
          kind: "union",
          members: [
            keyword("string"),
            keyword("number"),
            keyword("boolean"),
            keyword("null"),
            { kind: "array", element: JSON_VALUE },
            { kind: "object", members: [], index: JSON_VALUE },
          ],
        },
        false,
      ),
    ]);
  if (object)
    out.push([
      jsDoc('A JSON object: what `{ type: "object" }` alone describes.'),
      hardline,
      // A type alias, which a consumer's declarations can inline (an
      // unexported interface they cannot name, TS4058), and not an object
      // literal, which `consistent-type-definitions` would refuse.
      "type JsonObject = Record<string, JsonValue>;",
    ]);
  if (member)
    out.push([
      jsDoc(
        "A JSON value whose objects' members may be absent: what a member of an\nobject its schema leaves open holds, so that the named members (and their\noptional members) fit beside it.",
      ),
      hardline,
      printTypeAlias(
        "JsonMember",
        {
          kind: "union",
          members: [
            keyword("string"),
            keyword("number"),
            keyword("boolean"),
            keyword("null"),
            { kind: "array", element: JSON_MEMBER },
            {
              kind: "object",
              members: [],
              index: {
                kind: "union",
                members: [JSON_MEMBER, keyword("undefined")],
              },
            },
          ],
        },
        false,
      ),
    ]);
  return out;
}
