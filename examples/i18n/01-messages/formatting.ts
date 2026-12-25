/**
 * Numbers, sizes, durations, dates and lists in the reader's language, the
 * writing direction, the locale helpers, and the quoting rules of a message.
 * Each step is asserted.
 *
 * ```bash
 * bun 01-messages/formatting.ts
 * ```
 *
 * - `text.format` holds one language's formatters, made once on the
 *   platform's `Intl` and reused, so a page that formats a thousand rows
 *   builds each formatter once.
 * - A size that is missing (`undefined`, negative, not finite) reads as `—`,
 *   never `0 B`, so a size nobody measured is not shown as empty.
 * - `messages` may be a locale's JSON text as well as an object: the text of
 *   a translation file passes straight in.
 * - A `'` before `{`, `}`, `<` or `>` quotes literal text up to the next `'`,
 *   so a message can show a placeholder or a tag-like word as itself.
 */
import {
  canonicalLocale,
  createI18n,
  defineMessages,
  localeDirection,
  parseAcceptLanguage,
} from "@bunnery/i18n";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Formatting, direction and quoting");

const FILES = defineMessages("files", {
  /** Where the uploaded file went; `name` is the file's name. */
  saved: "Saved {name}.",
  /** Explains the placeholder syntax; the braces are shown as they are. */
  hint: "Type '{name}' where the name goes.",
  /** A sample service id, with its angle brackets shown. */
  service: "service:'<id>'",
  /** A sentence with an apostrophe. */
  owner: "It's Ada''s file.",
});

const i18n = createI18n({
  catalogues: [FILES],
  // A locale's messages as JSON text, as read from a translation file.
  messages: {
    de: JSON.stringify({ "files.saved": "{name} gespeichert." }),
    ar: { "files.saved": "تم حفظ {name}." },
  },
});

/* ------------------------------------------------------------------ */
step("Numbers and sizes");

const en = i18n.forLocale("en");
const de = i18n.forLocale("de");

checkEqual("a number in English", en.format.number(12_345.5), "12,345.5");
checkEqual("the same number in German", de.format.number(12_345.5), "12.345,5");
checkEqual(
  "a number with Intl options",
  en.format.number(0.256, { maximumFractionDigits: 1 }),
  "0.3",
);
checkEqual("bytes under a KiB", en.format.bytes(912), "912 B");
checkEqual("1.5 KiB", en.format.bytes(1536), "1.5 KiB");
checkEqual("a missing size is a dash", en.format.bytes(undefined), "—");
checkEqual("a negative size is a dash", en.format.bytes(-1), "—");
checkEqual("its own fallback", en.format.bytes(null, "unknown"), "unknown");
checkEqual("a percentage", en.format.percent(0.25), "25%");
checkEqual("a percentage with a decimal", en.format.percent(0.255, 1), "25.5%");

/* ------------------------------------------------------------------ */
step("Durations, relative times, dates, lists and units");

checkEqual("an hour and five minutes", en.format.duration(3_900_000), "1h 5m");
checkEqual("42 seconds", en.format.duration(42_000), "42s");
checkEqual("250 milliseconds", en.format.duration(250), "250ms");

const now = Date.UTC(2026, 0, 15, 12, 0, 0);
checkEqual(
  "three minutes ago",
  en.format.relative(now - 180_000, now),
  "3m ago",
);
checkEqual("in two hours", en.format.relative(now + 7_200_000, now), "in 2h");
checkEqual(
  "half a second ahead reads as now",
  en.format.relative(now + 500, now),
  "now",
);
checkEqual("a day ago", en.format.relative(now - 86_400_000, now), "yesterday");

const day = new Date(Date.UTC(2026, 0, 15, 12));
checkEqual(
  "a date in the reader's language",
  de.format.date(day, "long"),
  new Intl.DateTimeFormat("de", { dateStyle: "long" }).format(day),
);
checkEqual("a list", en.format.list(["a", "b", "c"]), "a, b, and c");
checkEqual("a German list", de.format.list(["a", "b", "c"]), "a, b und c");
checkEqual("a choice", en.format.list(["a", "b"], "disjunction"), "a or b");
checkEqual("a unit", en.format.unit(80, "kilometer-per-hour"), "80 km/h");
checkEqual("a long unit", en.format.unit(3, "second", "long"), "3 seconds");

/* ------------------------------------------------------------------ */
step("Messages as JSON text, and the writing direction");

checkEqual(
  "German from JSON text",
  de.t(FILES.saved, { name: "a.txt" }),
  "a.txt gespeichert.",
);
checkEqual("German reads left to right", de.dir, "ltr");

const ar = i18n.forLocale("ar");
checkEqual("Arabic reads right to left", ar.dir, "rtl");
const arabic = ar.t(FILES.saved, { name: "a.txt" });
show("Arabic, with the name isolated", JSON.stringify(arabic));
check(
  "the name is wrapped in isolation marks",
  arabic.includes("\u2068a.txt\u2069"),
  arabic,
);
check(
  "an English value is not wrapped",
  !en.t(FILES.saved, { name: "a.txt" }).includes("\u2068"),
);

/* ------------------------------------------------------------------ */
step("The locale helpers");

checkEqual("a canonical tag", canonicalLocale("pt-br"), "pt-BR");
checkEqual("not a tag", canonicalLocale("not a tag!"), undefined);
checkEqual("not a string", canonicalLocale(42), undefined);
checkEqual(
  "Accept-Language by weight, * and q=0 left out",
  parseAcceptLanguage("fr-ca;q=0.5, de, *, es;q=0, en-gb;q=0.8"),
  ["de", "en-GB", "fr-CA"],
);
checkEqual("an empty header", parseAcceptLanguage(""), []);
checkEqual("Hebrew is right to left", localeDirection("he"), "rtl");
checkEqual("Persian is right to left", localeDirection("fa-IR"), "rtl");
checkEqual("Japanese is left to right", localeDirection("ja"), "ltr");
checkEqual("a bad tag reads left to right", localeDirection("!!"), "ltr");

/* ------------------------------------------------------------------ */
step("Quoting in a message");

checkEqual(
  "quoted braces are text",
  en.t(FILES.hint),
  "Type {name} where the name goes.",
);
checkEqual("a quoted tag is text", en.t(FILES.service), "service:<id>");
checkEqual(
  "'' is one apostrophe, a lone ' is itself",
  en.t(FILES.owner),
  "It's Ada's file.",
);
checkEqual(
  "rich() needs no renderer for a quoted tag",
  en.rich(FILES.service, {}),
  ["service:<id>"],
);

summary();
