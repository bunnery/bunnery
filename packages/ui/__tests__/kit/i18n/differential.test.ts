/**
 * The differential test: the kit's message layer against intl-messageformat
 * (a devDependency of this package only), on a corpus of messages, values
 * and locales, expecting the same text. Values in a right-to-left locale are
 * compared with the kit's isolation marks removed (intl-messageformat adds
 * none); that they are there, and only there, is checked too. Dates are
 * formatted in several time zones.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { IntlMessageFormat } from "intl-messageformat";
import {
  createTranslator,
  ISOLATE_END,
  ISOLATE_START,
} from "../../../lib/kit/browser/i18n/translate";
import { localeDirection } from "../../../lib/kit/browser/i18n/locale";

/** The messages: every form of the subset, and the edge cases. */
const CORPUS: readonly string[] = [
  "Skip to content",
  "Hello {name}",
  "{count, plural, =0 {No jobs} one {# job} other {# jobs}} in {queue}",
  "{count, plural, one {# line} other {# lines}} dropped",
  "{count, plural, =1 {exactly one} other {# of them}}",
  "{n, plural, zero {zero #} one {one #} two {two #} few {few #} many {many #} other {other #}}",
  "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}} attempt",
  "{state, select, failed {Retrying} dead {Dead} other {Waiting}}",
  "{state, select, failed {Retrying {count, plural, one {# time} other {# times}}} other {Waiting}}",
  "{count, plural, one {# job {state, select, failed {failed #} other {ok}}} other {# jobs}}",
  "Ran on {at, date, short}",
  "Ran on {at, date, medium}",
  "Ran on {at, date, long}",
  "Ran on {at, date, full}",
  "Ran on {at, date}",
  "At {at, time, short}",
  "At {at, time}",
  "At {at, time, long}",
  "{n, number} items, {n, number, integer} whole, {ratio, number, percent} done",
  "{big, number, compact} requests",
  "It''s '{'literal'}' and a } brace, '<'b'>' too",
  "Run <code>{command}</code> to fix <b>it</b>",
  "<link>Open the queue {queue}</link> or <b>stay <i>here</i></b>",
  "a < b and <x/> stay text",
  "{count, plural, one {<b>#</b> run} other {<b>#</b> runs}} on {runner}",
  "Value {name} and number {count}",
];

/** Values: a first set and a second, so each branch is reached. */
const VALUES: readonly Readonly<Record<string, unknown>>[] = [
  {
    name: "Ada",
    count: 0,
    queue: "mail",
    state: "failed",
    n: 1,
    at: Date.UTC(2026, 11, 24, 12),
    ratio: 0.256,
    big: 1234,
    command: "bun install",
    runner: "r-1",
  },
  {
    name: "checkout-api",
    count: 1,
    queue: "q",
    state: "dead",
    n: 2,
    at: Date.UTC(2026, 0, 1, 23, 59),
    ratio: 1,
    big: 98_765_432,
    command: "x",
    runner: "r-2",
  },
  {
    name: 42,
    count: 12_345,
    queue: "q",
    state: "other",
    n: 11,
    at: Date.UTC(2025, 5, 30, 0, 0),
    ratio: 0.5,
    big: 0,
    command: "y",
    runner: "r-3",
  },
  {
    name: "x",
    count: -3,
    queue: "q",
    state: "dead",
    n: 1.5,
    at: Date.UTC(2026, 2, 3, 4, 5),
    ratio: 0.0001,
    big: -12_000,
    command: "z",
    runner: "r",
  },
  {
    name: "y",
    count: 2,
    queue: "q",
    state: "failed",
    n: 103,
    at: Date.UTC(2026, 6, 7, 8, 9),
    ratio: 2.5,
    big: 5_000_000_000,
    command: "w",
    runner: "s",
  },
];

/** The locales: English and the languages whose plurals or scripts test the most. */
const LOCALES: readonly string[] = [
  "en",
  "fr",
  "ar",
  "pl",
  "ru",
  "ja",
  "cy",
  "de",
  "he",
];

/** The time zones dates are formatted in. */
const ZONES: readonly string[] = ["UTC", "America/New_York", "Asia/Kolkata"];

const savedZone = process.env.TZ;
afterAll(() => {
  if (savedZone === undefined) delete process.env.TZ;
  else process.env.TZ = savedZone;
});

/** Renders a tag as text, the same for both. */
const tagText = (name: string, children: readonly unknown[]) =>
  `[${name}:${children.join("")}]`;

/** intl-messageformat's text for a message, with each tag as {@link tagText}. */
function reference(
  message: string,
  locale: string,
  values: Readonly<Record<string, unknown>>,
): string {
  const format = new IntlMessageFormat(message, locale, {
    number: { compact: { notation: "compact" } },
  });
  const tags = Object.fromEntries(
    ["code", "b", "i", "link"].map((name) => [
      name,
      (chunks: unknown[]) => tagText(name, chunks),
    ]),
  );
  const out = format.format({ ...values, ...tags } as Record<string, never>);
  return Array.isArray(out) ? out.join("") : String(out);
}

describe("the kit's message layer against intl-messageformat", () => {
  for (const zone of ZONES) {
    for (const locale of LOCALES) {
      it(`${locale}, time zone ${zone}: the same text for every message and value`, () => {
        process.env.TZ = zone;
        const translator = createTranslator({ locale });
        const rtl = localeDirection(locale) === "rtl";
        const differences: string[] = [];
        let isolated = 0;
        for (const message of CORPUS) {
          for (const values of VALUES) {
            const ours = translator
              .rich(message, message, values, {
                tag: tagText,
                isolate: (value) => `${ISOLATE_START}${value}${ISOLATE_END}`,
              })
              .join("");
            if (ours.includes(ISOLATE_START)) isolated += 1;
            const plain = ours
              .replaceAll(ISOLATE_START, "")
              .replaceAll(ISOLATE_END, "");
            const theirs = reference(message, locale, values);
            if (plain !== theirs)
              differences.push(
                `${JSON.stringify(message)} ${JSON.stringify(values)}: ${JSON.stringify(plain)} ≠ ${JSON.stringify(theirs)}`,
              );
          }
        }
        expect(differences).toEqual([]);
        // Isolation marks in a right-to-left locale, and never in another.
        expect(isolated > 0).toBe(rtl);
      });
    }
  }

  it("negative control: the comparison sees a formatting difference (Intl's dateStyle for ICU's medium, in Arabic)", () => {
    process.env.TZ = "UTC";
    const at = Date.UTC(2026, 11, 24, 12);
    const theirs = reference("{at, date, medium}", "ar", { at });
    const wrong = new Intl.DateTimeFormat("ar", { dateStyle: "medium" }).format(
      at,
    );
    expect(wrong).not.toBe(theirs);
    expect(
      createTranslator({ locale: "ar" }).text("k", "{at, date, medium}", {
        at,
      }),
    ).toBe(theirs);
  });
});
