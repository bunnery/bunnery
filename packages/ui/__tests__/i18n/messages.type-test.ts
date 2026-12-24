/**
 * Compile-time checks of the message layer's types, read by `bun run check`
 * (`bun test` never reads a `*.type-test.ts`). Each `@ts-expect-error` is a
 * negative control: if the types stopped refusing that line, the directive
 * would be unused and the check would fail (TS2578).
 */
import type {
  HasTags,
  MessageArgs,
  MessageArgsParam,
  MessageTags,
  PlainKeys,
  RichArgs,
  UiLocaleOptions,
  UiMessages,
} from "../../lib/kit/browser/i18n/types";

/** `true` when `A` and `B` are the same type. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/** Accepts `true` only. */
function assert<T extends true>(): T | void {}

/** A flattened object type, for comparing intersections. */
type Flat<T> = { [K in keyof T]: T[K] };

// Plain arguments take text or a number; typed ones their kind's value.
assert<Equal<Flat<MessageArgs<"Hello {name}">>, { name: string | number }>>();
assert<
  Equal<
    Flat<MessageArgs<"{n, number} at {at, date, short} and {t, time}">>,
    { n: number; at: Date | number; t: Date | number }
  >
>();

// A plural's count is a number, and its branches' arguments count too.
assert<
  Equal<
    Flat<
      MessageArgs<"{count, plural, one {# job in {queue}} other {# jobs by {who}}}">
    >,
    { count: number; queue: string | number; who: string | number }
  >
>();

// A select's value is one of its selectors, any string with `other`.
type Select = Flat<MessageArgs<"{s, select, failed {F} dead {D} other {O}}">>;
assert<Equal<Select["s"], "failed" | "dead" | (string & {})>>();

// A message without arguments takes none.
assert<Equal<MessageArgsParam<"Skip to content">, []>>();
assert<
  Equal<MessageArgsParam<"Hi {name}">, [args: { name: string | number }]>
>();

// Tags.
assert<
  Equal<MessageTags<"Run <code>{c}</code> or <link>x</link>">, "code" | "link">
>();
assert<Equal<MessageTags<"a < b and <x/>">, never>>();
assert<Equal<HasTags<"plain">, false>>();
assert<Equal<HasTags<"<b>x</b>">, true>>();

// The keys a plain call takes leave out messages with tags.
const catalogue = {
  plain: "Hello",
  rich: "Read <link>the guide</link>",
} as const;
assert<Equal<PlainKeys<typeof catalogue>, "plain">>();
void catalogue;

// A rich call's renderers are named after its tags.
type Rich = RichArgs<"Run <code>{command}</code>", string>;
const rich: Rich = { command: "ls", code: (children) => `[${children}]` };
void rich;

// ---- Negative controls ----------------------------------------------------

/** A call that takes message `S`'s arguments, as `t()` does. */
declare function call<S extends string>(
  message: S,
  ...args: MessageArgsParam<S>
): string;

call("Hello {name}", { name: "Ada" });
call("Skip to content");
call("{count, plural, one {#} other {#}}", { count: 2 });
call("{s, select, a {A} b {B}}", { s: "a" });

// @ts-expect-error the argument `name` is missing
call("Hello {name}");
// @ts-expect-error `nom` is not an argument of this message
call("Hello {name}", { nom: "Ada" });
// @ts-expect-error a plural's count is a number
call("{count, plural, one {#} other {#}}", { count: "2" });
// @ts-expect-error a select without `other` takes its selectors only
call("{s, select, a {A} b {B}}", { s: "c" });
// @ts-expect-error a message without arguments takes none
call("Skip to content", { extra: 1 });
// @ts-expect-error a date takes a Date or a number
call("{at, date}", { at: "yesterday" });

// @ts-expect-error a rich call needs a renderer for each tag
const missing: Rich = { command: "ls" };
void missing;

// The options' keys narrow to a UI's keys.
type Keys = "kit.locale.label" | "jobs.runners.killed";
const options: UiLocaleOptions<Keys> = {
  locale: "auto",
  messages: { fr: { "kit.locale.label": "Langue" } },
};
void options;
const wrongKey: UiMessages<Keys> = {
  // @ts-expect-error there is no message with this key
  fr: { "kit.locale.lable": "Langue" },
};
void wrongKey;
