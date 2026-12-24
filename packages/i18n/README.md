# @bunnery/i18n

> **Being built.** This package is new in 4.4.0, and its parts land one by
> one. This README describes what has landed.

Messages in many languages, for a Bun server and a browser alike. No
dependency, and nothing runs when it is imported.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Messages](#messages)
- [Checking translations](#checking-translations)
- [Choosing a language](#choosing-a-language)
- [What it exports](#what-it-exports)
- [Browser safety and tree-shaking](#browser-safety-and-tree-shaking)

## Requirements

- **Bun 1.4.2 or later** on the server. The root entry runs in any browser
  with `Intl`.
- **TypeScript 5.9, 6.0 or 7.0**, if you type-check.

## Installation

```sh
bun add @bunnery/i18n
```

## Messages

Each area of an app writes its English once, in a catalogue, and translations
are kept by full key. Messages are ICU MessageFormat: arguments, plurals,
selects, numbers, dates and tags.

```ts
import { createI18n, defineMessages } from "@bunnery/i18n";

export const CHECKOUT = defineMessages("checkout", {
  items: "{count, plural, one {# item} other {# items}}",
  total: "Total: {amount, number}",
  terms: "Read the <link>terms</link>.",
});

const i18n = createI18n({
  catalogues: [CHECKOUT],
  messages: {
    fr: {
      "checkout.items": "{count, plural, one {# article} other {# articles}}",
    },
  },
});

const text = i18n.forLocale(i18n.negotiate(request.headers.get("accept-language")));
text.t(CHECKOUT.items, { count: 3 }); // "3 articles"
text.t(CHECKOUT.total, { amount: 12.5 }); // "Total: 12.5": no French yet, so English
```

- **`defineMessages(namespace, messages)`** returns the catalogue: each key
  is an entry (`CHECKOUT.items` is `{ key: "checkout.items", message }`), and
  the catalogue's `namespace` and `messages` are kept, so neither is a key. A
  namespace is a word or dotted words (`"checkout"`, `"jobs.runners"`), a key
  one word (`"killRequested"`). Comments on the keys are the translators'
  notes.
- **`createI18n(options)`** takes `catalogues`, `messages` (each locale's
  text by full key, an object or its JSON text), `locales` (the languages
  offered; by default English, `fallbackLocale` and each locale of
  `messages`) and `fallbackLocale` (default `"en"`). It checks every message
  when it is made, and throws a `TypeError` naming the locale and the key for
  one it could not show: a key no catalogue has, ICU that does not parse, an
  argument or a tag the English does not have, or a plural the English varies
  without a category its language uses (Polish needs `few` and `many`).
- **`i18n.negotiate(header, { stored })`** gives the locale to answer in: a
  `stored` choice (from a cookie) when it is offered, else the first offered
  language `Accept-Language` asks for (a request for `fr-CA` finds `fr`),
  else `fallbackLocale`.
- **`i18n.forLocale(locale)`** gives that language's `LocaleText`, made once
  and reused by every request: its `t`, `rich`, `format`, `locale` and `dir`.
  `t` and `rich` work unbound, so `const { t } = text` is fine.
- **A key is looked up** in the reader's locale, then each less specific tag
  (`pt-BR`, then `pt`), then `fallbackLocale`, then the English of
  `messages.en`, then the catalogue's English, so a partial translation still
  shows a whole page. A key no catalogue has is shown as itself.
- **`text.t(entry, args)`** is typed from the English: `count` above must be
  a number, a misspelled argument does not compile, and a message with no
  argument takes none. `text.t("checkout.items", args)` takes a key, untyped,
  for a template.
- **`text.rich(entry, args)`** renders tags: each tag's function in `args`
  is given the tag's content, and the result is a list of text and whatever
  the functions return (`rich(CHECKOUT.terms, { link: (c) => <a href="/terms">{c}</a> })`).
- **In a right-to-left language** (`text.dir` is `"rtl"`) each value placed
  in a sentence is wrapped in Unicode isolation marks, so a name or a number
  reads the right way round.
- **`text.format`** holds the language's formatters on the platform's `Intl`:
  `number`, `bytes`, `percent`, `duration`, `date`, `time`, `dateTime`,
  `relative`, `list` and `unit`.

## Checking translations

```ts
import { checkMessages } from "@bunnery/i18n";
import fr from "./messages/fr.json";

expect(checkMessages([CHECKOUT], { fr })).toEqual([]);
```

`checkMessages(catalogues, messages)` returns every problem `createI18n()`
would refuse, one sentence each, naming the locale and the key, so an app's
own test can hold its translation files to the English.

## Choosing a language

```ts
import { localeDirection, parseAcceptLanguage } from "@bunnery/i18n";

parseAcceptLanguage("fr-CH, fr;q=0.9, en;q=0.8"); // ["fr-CH", "fr", "en"]
localeDirection("ar"); // "rtl"
```

- **`parseAcceptLanguage(header)`** reads an `Accept-Language` header into
  its tags, canonical, highest weight first. It reads at most 8 tags from the
  first 512 characters, and leaves out `*`, a weight under `0.1` and anything
  that is not a language tag, so a hostile header costs little.
- **`canonicalLocale(tag)`** gives a tag's canonical form (`"pt-br"` is
  `"pt-BR"`), or `undefined` when it is not a tag.
- **`localeDirection(tag)`** is `"rtl"` for a language written right to
  left, else `"ltr"`.

## What it exports

| Entry | Runs in | What |
|---|---|---|
| `@bunnery/i18n` | a browser, Bun | `createI18n`, `defineMessages`, `checkMessages`, `canonicalLocale`, `parseAcceptLanguage`, `localeDirection`; the types `I18n`, `I18nOptions`, `LocaleText`, `MessageCatalogue`, `EnglishEntry`, `MessagesSource` |

## Browser safety and tree-shaking

The root entry reaches no `node:*` or `bun` module and no other package.
`package.json` declares `"sideEffects": false`, and a test holds it true: an
app that only negotiates a language bundles to under 1 KB, without the
message parser, and one that makes an instance to under 16 KB (6.5 KB
gzipped).
