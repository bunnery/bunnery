/**
 * The core's ICU parser: every form of the subset, quoting, each refusal
 * with its place, the shape of a message's arguments and tags, and printing
 * back to a message that parses the same.
 */
import { describe, expect, it } from "bun:test";
import {
  messageShape,
  PART,
  parseMessage,
  printMessage,
} from "../../lib/core/parse";

/** The kinds of a message's top-level parts, for compact expectations. */
function kinds(message: string): number[] {
  return parseMessage(message).map((part) => part.kind);
}

describe("parseMessage", () => {
  it("reads text, arguments and typed arguments", () => {
    expect(
      kinds("Hello {name}, {n, number} at {at, date, short} {at, time}"),
    ).toEqual([
      PART.text,
      PART.argument,
      PART.text,
      PART.number,
      PART.text,
      PART.date,
      PART.text,
      PART.time,
    ]);
    const [, , , date] = parseMessage(
      "a {n, number, percent} {at, date, long}",
    );
    expect(date).toMatchObject({ kind: PART.date, text: "at", style: "long" });
  });

  it("reads plural branches with =N, categories and #", () => {
    const [plural] = parseMessage(
      "{count, plural, =0 {No jobs} one {# job} other {# jobs}}",
    );
    expect(plural!.kind).toBe(PART.plural);
    expect([...plural!.branches!.keys()]).toEqual(["=0", "one", "other"]);
    expect(plural!.branches!.get("one")!.map((part) => part.kind)).toEqual([
      PART.pound,
      PART.text,
    ]);
  });

  it("reads selectordinal and select, # literal inside a select", () => {
    const [ordinal] = parseMessage(
      "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
    );
    expect(ordinal!.kind).toBe(PART.selectordinal);
    const [select] = parseMessage("{s, select, a {#1} other {x}}");
    expect(select!.branches!.get("a")).toEqual([
      {
        kind: PART.text,
        text: "#1",
        style: "",
        branches: null,
        children: null,
      },
    ]);
  });

  it("reads tags, nested, with arguments inside; <x/> and a lone < are text", () => {
    const [, tag] = parseMessage("Run <code>{command}</code> now");
    expect(tag).toMatchObject({ kind: PART.tag, text: "code" });
    expect(tag!.children!.map((part) => part.kind)).toEqual([PART.argument]);
    expect(parseMessage("a < b and <x/>")).toEqual([
      {
        kind: PART.text,
        text: "a < b and <x/>",
        style: "",
        branches: null,
        children: null,
      },
    ]);
    const [outer] = parseMessage("<b>bold <i>both</i></b>");
    expect(outer!.children!.at(-1)).toMatchObject({
      kind: PART.tag,
      text: "i",
    });
  });

  it("follows ICU's quoting", () => {
    const text = (message: string) =>
      parseMessage(message)
        .map((part) => part.text)
        .join("");
    expect(text("It''s")).toBe("It's");
    expect(text("'{'literal'}'")).toBe("{literal}");
    expect(text("don't")).toBe("don't");
    expect(text("'<b>'")).toBe("<b>");
    expect(text("a } b")).toBe("a } b");
  });

  it("every part has every field (one shape)", () => {
    const fields = (message: string) =>
      parseMessage(message).map((part) => Object.keys(part).join(","));
    for (const message of [
      "a",
      "{a}",
      "{a, number}",
      "{a, plural, other {x}}",
      "<b>x</b>",
    ]) {
      expect(fields(message)).toEqual(
        fields(message).map(() => "kind,text,style,branches,children"),
      );
    }
  });

  it.each([
    ["{}", "An argument without a name at 1"],
    ["{a", "Expected , or } after {a"],
    ["{a, plural, one {x}}", "an other branch is required"],
    ["{a, select, x {1} x {2} other {3}}", "the selector x appears twice"],
    ["{a, plural, offset:1 other {x}}", "offset is not supported"],
    [
      "{a, number, ::currency/EUR}",
      "the style must be integer, percent, compact",
    ],
    ["{a, date, yyyy}", "the style must be short, medium, long, full"],
    [
      "{a, money}",
      "the type must be number, date, time, plural, selectordinal or select",
    ],
    ["<b>open", "The tag <b> has no </b>"],
    ["close</b>", "A closing tag without its opening tag"],
    ["{a, plural, =x {1} other {2}}", "=x is not a number"],
    ["{a, select, other {x}", "is not closed"],
  ])("refuses %p with the place", (message, why) => {
    expect(() => parseMessage(message)).toThrow(SyntaxError);
    expect(() => parseMessage(message)).toThrow(why);
  });
});

describe("messageShape", () => {
  it("collects every argument and tag, nested ones included", () => {
    const shape = messageShape(
      parseMessage(
        "{count, plural, one {# in {queue}} other {# in <b>{queue}</b> by {who}}} at {at, date}",
      ),
    );
    expect([...shape.args.keys()].sort()).toEqual([
      "at",
      "count",
      "queue",
      "who",
    ]);
    expect([...shape.tags]).toEqual(["b"]);
  });

  // The same messages as `quoting.type-test.ts`, so the parser and the
  // type-level reading agree on what quoting hides.
  it("reads a quoted tag or brace as text, as the types do", () => {
    const cases: readonly [string, string[], string[]][] = [
      ["service:'<id>'", [], []],
      ["group:'<'id'>'", [], []],
      ["'<id>' or <code>x</code>", [], ["code"]],
      ["It's <b>here</b>", [], ["b"]],
      ["''<b>x</b>''", [], ["b"]],
      ["'<a''s>' <b>x</b>", [], ["b"]],
      ["'<open <b>x</b>", [], []],
      ["Write '{name}' as is", [], []],
      ["'{x}' is {y}", ["y"], []],
      ["''{name}''", ["name"], []],
      ["{n, plural, one {'{one}'} other {{who} and #}}", ["n", "who"], []],
      ["'<id>' is <b>{id}</b>", ["id"], ["b"]],
    ];
    for (const [message, args, tags] of cases) {
      const shape = messageShape(parseMessage(message));
      expect([...shape.args.keys()].sort(), message).toEqual(args);
      expect([...shape.tags], message).toEqual(tags);
    }
  });
});

describe("printMessage", () => {
  it.each([
    "Hello {name}",
    "{count, plural, =0 {None} one {# job} other {# jobs}} in {queue}",
    "{s, select, a {A} other {B #}}",
    "It''s '{'braced'}' <b>{x}</b> and a '<' sign",
    "{n, number, percent} {at, date, short} {at, time}",
  ])("prints %p back to the same parts", (message) => {
    const parts = parseMessage(message);
    expect(parseMessage(printMessage(parts))).toEqual(parts);
  });

  it("rewrites literal text only", () => {
    const printed = printMessage(
      parseMessage("Hi {name}, {n, plural, one {# job} other {# jobs}}"),
      (text) => text.toUpperCase(),
    );
    expect(printed).toBe("HI {name}, {n, plural, one {# JOB} other {# JOBS}}");
  });
});
