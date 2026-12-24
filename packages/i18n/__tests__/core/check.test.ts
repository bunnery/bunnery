/**
 * The checks of messages: their shape, ICU, keys, arguments and tags
 * against a table, and the plural branches a locale needs.
 */
import { describe, expect, it } from "bun:test";
import type { MessageTable } from "../../lib/core/check";
import { messagesProblems } from "../../lib/core/check";

const TABLE: MessageTable = {
  "kit.locale.label": { args: [], tags: [] },
  "jobs.runners.killed": { args: ["count", "runner"], tags: [] },
  "jobs.runners.help": { args: [], tags: ["link"] },
};

describe("messagesProblems", () => {
  it("passes good messages, partial ones included", () => {
    expect(
      messagesProblems(
        {
          fr: {
            "kit.locale.label": "Langue",
            "jobs.runners.killed":
              "{count, plural, one {# exécution arrêtée} other {# exécutions arrêtées}} sur {runner}",
          },
          "pt-br": { "jobs.runners.help": "Leia <link>como</link>." },
        },
        TABLE,
      ),
    ).toEqual([]);
    expect(messagesProblems(undefined, TABLE)).toEqual([]);
  });

  it("names each problem with its locale and key", () => {
    expect(
      messagesProblems(
        {
          fr: {
            "kit.locale.lable": "Langue",
            "kit.locale.label": "  ",
            "jobs.runners.killed": "{count} sur {machine}",
            "jobs.runners.help": "Lire <a>ceci</a>",
          },
          "not a tag": {},
          de: "Sprache",
          es: { "kit.locale.label": "{oops" },
        },
        TABLE,
      ),
    ).toEqual([
      'messages["fr"]["kit.locale.lable"]: there is no message with this key',
      'messages["fr"]["kit.locale.label"] must be a non-empty string',
      'messages["fr"]["jobs.runners.killed"]: {machine} is not an argument of this message (it takes {count}, {runner})',
      'messages["fr"]["jobs.runners.help"]: <a> is not a tag of this message',
      'messages["not a tag"]: "not a tag" is not a BCP 47 language tag',
      'messages["de"] must be an object of keys and messages',
      'messages["es"]["kit.locale.label"]: Expected , or } after {oops at 5 in "{oops"',
    ]);
    expect(messagesProblems([], TABLE)).toEqual([
      "messages must be an object of locales, each an object of keys",
    ]);
  });

  it("without a table, checks the shape and ICU only", () => {
    expect(messagesProblems({ fr: { anything: "Bonjour {x}" } })).toEqual([]);
    expect(messagesProblems({ fr: { anything: "{x" } })).toHaveLength(1);
  });
});

describe("plural branches", () => {
  const english = {
    "jobs.runners.killed":
      "{count, plural, one {# run stopped} other {# runs stopped}} on {runner}",
    "kit.locale.label": "Language",
  };

  it("needs every category of the locale where the English varies", () => {
    expect(
      messagesProblems(
        {
          pl: {
            "jobs.runners.killed":
              "{count, plural, one {# zatrzymane} other {# zatrzymanych}} na {runner}",
          },
        },
        TABLE,
        { english },
      ),
    ).toEqual([
      'messages["pl"]["jobs.runners.killed"]: {count, plural} has no "few", "many" branch, which pl uses',
    ]);
    expect(
      messagesProblems(
        {
          pl: {
            "jobs.runners.killed":
              "{count, plural, one {# zatrzymane} few {# zatrzymane} many {# zatrzymanych} other {# zatrzymanych}} na {runner}",
          },
        },
        TABLE,
        { english },
      ),
    ).toEqual([]);
  });

  it("asks nothing of a plural the English does not vary, or without the English", () => {
    const only = { "x.y.z": "{n, plural, other {# %}}" };
    expect(
      messagesProblems(
        { pl: { "x.y.z": "{n, plural, other {# %}}" } },
        undefined,
        {
          english: only,
        },
      ),
    ).toEqual([]);
    // Negative control: the same Polish, checked without the English, passes too.
    expect(
      messagesProblems({
        pl: {
          "jobs.runners.killed":
            "{count, plural, one {# zatrzymane} other {# zatrzymanych}} na {runner}",
        },
      }),
    ).toEqual([]);
  });

  it("reads ordinals with the ordinal rules", () => {
    expect(
      messagesProblems(
        { en: { "a.b.c": "{n, selectordinal, one {#st} other {#th}}" } },
        undefined,
        {
          english: {
            "a.b.c":
              "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
          },
        },
      ),
    ).toEqual([
      'messages["en"]["a.b.c"]: {n, selectordinal} has no "two", "few" branch, which en uses',
    ]);
  });
});
