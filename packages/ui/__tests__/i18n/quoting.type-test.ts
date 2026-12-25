/**
 * Compile-time checks that the type-level reading of a message honours ICU
 * quoting as the parser does: `'{'`, `'}'`, `'<'` and `'>'` open a quoted
 * run that is literal text up to the next lone `'`, `''` is one apostrophe,
 * and any other `'` is an apostrophe. Read by `bun run check` (`bun test`
 * never reads a `*.type-test.ts`). Each `@ts-expect-error` is a negative
 * control: it fails the check if the line beneath it compiles.
 */
import type {
  HasTags,
  MessageArgs,
  MessageArgsParam,
  MessageTags,
  RichArgs,
} from "../../lib/kit/browser/i18n/types";

/** Whether two types are the same. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/** Accepts `true` only. */
function assert<T extends true>(): T | void {}

/** A flattened object type, for comparing intersections. */
type Flat<T> = { [K in keyof T]: T[K] };

// A quoted tag is text: `'<id>'` renders "<id>", and opens no tag.
assert<Equal<MessageTags<"service:'<id>'">, never>>();
assert<Equal<HasTags<"group:'<id>' or service:'<id>'">, false>>();
// Quoting each angle bracket on its own reads the same.
assert<Equal<MessageTags<"group:'<'id'>'">, never>>();
// A real tag beside a quoted one is still a tag.
assert<Equal<MessageTags<"'<id>' or <code>x</code>">, "code">>();
// An apostrophe that quotes nothing leaves the tag after it alone.
assert<Equal<MessageTags<"It's <b>here</b>">, "b">>();
// `''` is one apostrophe, so the tag after it is real.
assert<Equal<MessageTags<"''<b>x</b>''">, "b">>();
// An escaped apostrophe inside a quoted run does not end it.
assert<Equal<MessageTags<"'<a''s>' <b>x</b>">, "b">>();
// A run left open quotes the rest of the message.
assert<Equal<MessageTags<"'<open <b>x</b>">, never>>();

// A quoted brace is text, so it declares no argument.
assert<Equal<keyof MessageArgs<"Write '{name}' as is">, never>>();
assert<Equal<MessageArgsParam<"Write '{'name'}' as is">, []>>();
// A real argument beside a quoted one is still an argument.
assert<Equal<Flat<MessageArgs<"'{x}' is {y}">>, { y: string | number }>>();
// `''` before a brace is an apostrophe, and the brace opens an argument.
assert<Equal<Flat<MessageArgs<"''{name}''">>, { name: string | number }>>();
// Quoting inside a plural's branch is read too.
assert<
  Equal<
    Flat<MessageArgs<"{n, plural, one {'{one}'} other {{who} and #}}">>,
    { n: number; who: string | number }
  >
>();
// A message that is only `string` still reads as before.
assert<Equal<MessageTags<string>, never>>();

/** The rich arguments of a message quoting a tag beside a real one. */
type Mixed = RichArgs<"'<id>' is <b>{id}</b>", string>;
export const mixed: Mixed = { id: "a", b: (children) => children };
// @ts-expect-error a quoted tag takes no renderer
export const extra: Mixed = { id: "a", b: (c) => c, x: (c: string) => c };
// @ts-expect-error the real tag still needs its renderer
export const missing: Mixed = { id: "a" };
