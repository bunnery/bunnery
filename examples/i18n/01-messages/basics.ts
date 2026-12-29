/**
 * Messages in English and their translations — start here. A catalogue holds
 * the English, `createI18n()` the translations, and `forLocale()` one
 * language's text. Each step is asserted.
 *
 * ```bash
 * bun 01-messages/basics.ts
 * ```
 *
 * - A key is looked up in the reader's language, then its less specific tags
 *   (`pt-BR`, then `pt`), then the fallback language, then the English, so a
 *   partly translated language still gives whole sentences.
 * - Numbers and dates take the reader's language, also in a message that
 *   falls back to English.
 * - `t()` is typed from the English: `count` must be a number, and a
 *   misspelled argument does not compile.
 * - In a right-to-left language each value placed in a sentence is wrapped
 *   in Unicode isolation marks, so a name or a number reads the right way.
 */
import { createI18n, defineMessages } from "@bunnery/i18n";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Messages and their translations");

const SHOP = defineMessages("shop", {
  /** Greets the reader by first name. */
  hello: "Hello, {name}!",
  /** How many items are in the basket. */
  basket:
    "{count, plural, =0 {Your basket is empty} one {# item} other {# items}}",
  /** The basket's total; amount is a number. */
  total: "Total: {amount, number}",
  /** A link to the terms; keep the tags around the linked words. */
  terms: "Read the <link>terms</link>.",
});

const i18n = createI18n({
  catalogues: [SHOP],
  messages: {
    fr: {
      "shop.hello": "Bonjour, {name} !",
      "shop.basket":
        "{count, plural, =0 {Votre panier est vide} one {# article} many {# d’articles} other {# articles}}",
    },
    pt: { "shop.hello": "Olá, {name}!" },
    "pt-BR": { "shop.hello": "Oi, {name}!" },
    ar: { "shop.hello": "مرحبًا، {name}!" },
  },
});

/* ------------------------------------------------------------------ */
step("One language's text");

const fr = i18n.forLocale("fr");
show("hello", fr.t(SHOP.hello, { name: "Ada" }));
checkEqual("French", fr.t(SHOP.hello, { name: "Ada" }), "Bonjour, Ada !");
checkEqual("a French plural", fr.t(SHOP.basket, { count: 3 }), "3 articles");
checkEqual(
  "an exact match before the plural",
  fr.t(SHOP.basket, { count: 0 }),
  "Votre panier est vide",
);

/* ------------------------------------------------------------------ */
step("A message a language lacks falls back");

checkEqual(
  "French has no total yet: the English, with a French number",
  fr.t(SHOP.total, { amount: 12.5 }),
  "Total: 12,5",
);
checkEqual(
  "pt-BR has its own greeting",
  i18n.forLocale("pt-BR").t(SHOP.hello, { name: "Ada" }),
  "Oi, Ada!",
);
checkEqual(
  "pt-PT has none, so Portuguese",
  i18n.forLocale("pt-PT").t(SHOP.hello, { name: "Ada" }),
  "Olá, Ada!",
);

/* ------------------------------------------------------------------ */
step("The language a request asks for");

checkEqual("fr-CA finds French", i18n.negotiate("fr-CA, en;q=0.5"), "fr");
checkEqual("German is not offered", i18n.negotiate("de"), "en");
checkEqual(
  "a stored choice wins",
  i18n.negotiate("fr", { stored: "pt-BR" }),
  "pt-BR",
);

/* ------------------------------------------------------------------ */
step("Tags, numbers and right-to-left text");

const en = i18n.forLocale("en");
checkEqual(
  "rich() hands each tag's content to a function",
  en.rich(SHOP.terms, { link: (children) => `[${children.join("")}](/terms)` }),
  ["Read the ", "[terms](/terms)."],
);
// A renderer with typed parameters types the result: `string[]` here, so
// each part is a string. An inline one, above, leaves it `unknown[]`.
const markdownLink = (words: readonly string[]): string =>
  `[${words.join("")}](/terms)`;
const terms = en.rich(SHOP.terms, { link: markdownLink });
checkEqual(
  "rich() with a typed renderer gives text",
  terms.map((part) => part.toUpperCase()).join(""),
  "READ THE [TERMS](/TERMS).",
);
checkEqual(
  "numbers in the language's own format",
  i18n.forLocale("fr").format.number(1234.5),
  "1\u202F234,5", // French groups digits with a narrow space
);
const ar = i18n.forLocale("ar");
checkEqual("Arabic is right to left", ar.dir, "rtl");
checkEqual(
  "a name in Arabic text is isolated",
  ar.t(SHOP.hello, { name: "Ada" }),
  "مرحبًا، \u2068Ada\u2069!",
);

summary();
