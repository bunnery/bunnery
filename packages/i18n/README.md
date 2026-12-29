# @bunnery/i18n

Messages in many languages, for a Bun server and a browser alike. No
dependency, and nothing runs when it is imported.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Messages](#messages)
- [Checking translations](#checking-translations)
- [Loading messages](#loading-messages)
- [Machine translation](#machine-translation)
- [Limits](#limits)
- [Caching](#caching)
- [Waiting for a language](#waiting-for-a-language)
- [Testing](#testing)
- [Pseudo-locales](#pseudo-locales)
- [The command line](#the-command-line)
- [Choosing a language](#choosing-a-language)
- [On a server](#on-a-server)
- [Languages for a page](#languages-for-a-page)
- [Translated error answers](#translated-error-answers)
- [In React](#in-react)
- [What it exports](#what-it-exports)
- [Browser safety and tree-shaking](#browser-safety-and-tree-shaking)

## Requirements

- **Bun 1.4.2 or later** on the server. The root entry runs in any browser
  with `Intl`.
- **TypeScript 5.9, 6.0 or 7.0**, if you type-check.
- **`@bunnery/common`** for `@bunnery/i18n/http` only, which is written in
  its types (`@bunnery/nest` on the Bun adapter has it).
- **React 19** for `@bunnery/i18n/react` only.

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
text.t(CHECKOUT.total, { amount: 12.5 }); // "Total: 12,5": no French yet, so English, with a French number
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
  A renderer with typed parameters types the result: with
  `link = (words: readonly string[]): string => …` the result is a
  `string[]`, and with one taking and making an `Element`, a
  `(string | Element)[]`. An inline renderer's content is typed, but its
  result is not inferred from it: its list is `unknown[]`, so annotate it.
- **Quoting**: a `'` before `{`, `}`, `<` or `>` starts literal text, up to
  the next `'`, so `"service:'<id>'"` shows `service:<id>` and
  `"'{name}'"` shows `{name}`; `''` is one apostrophe, and any other `'` is
  itself (`"It's"`). Quoted text is neither an argument nor a tag, for the
  types of `t` and `rich` as well: `"service:'<id>'"` needs no `id` renderer.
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

## Loading messages

`messages[locale]` may also be a function that loads the locale's messages:
from a file, an HTTP service, a database.

```ts
const i18n = createI18n({
  catalogues: [CHECKOUT],
  messages: {
    fr: frMessages,                                   // an object, in code
    de: await Bun.file("locales/de.json").text(),     // JSON text
    es: async (lang, { signal, etag }) =>             // loaded
      fetch(`https://translations.example.com/${lang}.json`, {
        signal,
        headers: etag === undefined ? {} : { "if-none-match": etag },
      }),
  },
});
```

- **It is called the first time the locale is needed**, one load at a time
  per locale, and again when its copy is older than `cache.ttl` (10 minutes):
  the stale copy is shown while one reload runs. `i18n.refresh(locale?)`
  reloads now, and `cache.refreshInterval` on a timer.
- **It answers** an object, JSON text, a `fetch` `Response` (its ETag is
  kept and handed back as `etag`, and a `304` keeps the copy), or
  `{ notModified: true }` to keep the copy it has. It may answer directly,
  as a synchronous `bun:sqlite` query or `readFileSync` does, or with a
  promise.
- **Until it has loaded, the text falls back** along the lookup order, so no
  request waits on it. `i18n.subscribe(listener)` is told each locale whose
  text changed.
- **What it loads is checked** as the messages in code are, and a message
  that fails is left out, with one warning naming the locale, the key and
  the problem; the rest are used. A load that fails, times out
  (`cache.timeoutMs`, 10 seconds) or answers something that is not an object
  of messages keeps the last good copy, with one warning; a first load that
  fails is tried again after `limits.cooldownMs`.
- **The messages in code win** over what a source loads.
- `i18n.close()` stops the timers and aborts the loads in flight.

## Machine translation

```ts
const i18n = createI18n({
  catalogues: [CHECKOUT],
  locales: ["en", "fr", "de"],
  translate: async ({ lang, message, enValue, note, signal }) =>
    myService.translate(enValue, lang, { signal }),
  limits: { charactersPerDay: 500_000 },
});
```

- **`translate`** is called for a key that the reader's locale (and its
  less specific tags) has no message for; never for English. `message` is
  the key, `enValue` its English, `note` what a translator should know
  (when the English comes with notes: a stream's entries, or the command
  line's `translate`, which reads the JSDoc; a catalogue holds none at run
  time), `signal` aborts on the timeout or `close()`. It may be a function, or an
  adapter object `{ name, translate, translateMany }` whose `translateMany`
  takes a batch and answers the texts in order.
- **At render, nothing waits for it.** A key met without a translation shows
  its fallback at once; the keys met within `limits.collectMs` (50 ms) are
  sent together, one request per distinct English, and once translated the
  text changes underneath (`subscribe()` listeners run).
- **Every translation is checked** before it is used or cached: it parses,
  uses no argument or tag its English lacks, and has the plural categories
  its language uses. One that fails is dropped, with one warning, is not
  cached, and is asked again after `limits.cooldownMs`. A translation is
  text: only the English's tags can become elements.
- **A human translation always wins**: one in `messages` (or a source) is
  never sent for translation.
- **`i18n.provenance(locale, key)`** says when a key's text is a machine
  translation: `{ value, source: "machine", translator, at }`, where
  `translator` is the adapter's `name` (or the function's).
- **A whole language at once**: a source function can fill its locale from
  a stream of English with its helpers' `translate`. The stream is the
  catalogues' English (`english()`), or NDJSON bytes, one
  `{ "key": …, "message": …, "note"?: … }` a line, read one line at a time, so
  a large catalogue is never held whole:

  ```ts
  messages: {
    pt: async (lang, { translate }) =>
      translate(Bun.file("locales/en.ndjson").stream(), lang),
  },
  ```

  Measured with 1,000,000 entries (an 88 MB file) and a fake translator, the
  process's peak memory was 1.3 to 1.5 times that of the translations alone;
  reading the file whole first, 2.3 times.

### DeepL

```ts
import { deeplTranslator } from "@bunnery/i18n/deepl";

const i18n = createI18n({
  catalogues: [CHECKOUT],
  translate: deeplTranslator({ apiKey: Bun.env.DEEPL_API_KEY! }),
});
```

`deeplTranslator({ apiKey, endpoint?, formality?, glossaryId? })` calls
DeepL's text translation API with `fetch`, and needs no dependency.

- **The ICU stays out of DeepL's way.** Each message is sent as XML: the
  text is translated, and every argument, plural, select and tag becomes an
  element DeepL keeps in place, put back as ICU when the answer arrives. A
  plural is sent with every category the language uses for a count, each
  one it lacks written from `other`, so a language with more plural forms
  than English (Polish, Russian, Arabic) comes back whole; review those,
  since DeepL sees the same English in each.
- **Batches.** Messages of one language and one note go in one request, up
  to 50 messages and 100 KiB of text; the note is sent as DeepL's
  `context`, which shapes the translation and is not translated.
- **`endpoint`** defaults to `https://api-free.deepl.com` for a key ending
  in `:fx` (the free plan) and `https://api.deepl.com` for any other.
  **`formality`** is `"more"`, `"less"`, `"prefer_more"`, `"prefer_less"` or
  `"default"`; **`glossaryId`** applies one of your DeepL glossaries.
- **Languages.** The target is the language alone (`fr-CA` asks for
  French), except for the variants DeepL tells apart: `en-GB` and other
  English (`EN-US`), `pt-BR` and other Portuguese (`PT-PT`), and Chinese in
  traditional (`zh-Hant`, `zh-TW`, `zh-HK`, `zh-MO`) or simplified script.
- **Failures.** A `429` or a `5xx` is tried again, after the `Retry-After`
  DeepL sends when it sends one; any other status (`403` a wrong key, `456`
  the quota used up) fails the batch at once, with DeepL's status and
  message and never the key, and its error carries `retryable: false`, so
  no call is made for `cooldownMs`. An answer whose markup does not match what was sent is
  refused.
- **Keep the key on a server.** The adapter runs wherever `fetch` does, but
  in a page it would hand the key to every visitor: let the browser get
  translations from the server's `i18nRoutes` instead.

### A language model

```ts
import { llmTranslator } from "@bunnery/i18n/llm";

const translate = llmTranslator({
  name: "my-model",
  complete: (prompt, { signal }) => myModel.complete(prompt, { signal }),
});
```

`llmTranslator({ complete, name? })` translates with any model through the
completion function the app passes, so the package depends on no provider
or SDK. `complete(prompt, { signal })` resolves with the text of the
model's answer; pass `signal` on so a timed-out request stops. Messages of
one language go in one prompt, which asks the model to keep every
placeholder, tag and plural selector, to give a plural each category the
language uses, and to answer with a JSON array of strings in order. The
array is read out of a code fence or any text around it; an answer without
one, or with the wrong number of strings, fails the batch. `name` (default
`"llm"`) is what `i18n.provenance()` records. An error `complete` throws
reaches the limits as it is: give one `retryable: false` when another try
would meet the same refusal (the model's API answered `401` or `403`), and
it is not tried again.

```ts
complete: async (prompt, { signal }) => {
  const response = await fetch(modelUrl, { method: "POST", body: prompt, signal });
  if (response.status === 401 || response.status === 403) {
    throw Object.assign(new Error(`model API answered ${response.status}`), { retryable: false });
  }
  return response.text();
},
```

### Another service

Any service that takes text and a language works as a `translate`
function, and the checks above hold its answers to the English. Google
Cloud Translation, for one, translates HTML and leaves alone what is
marked `translate="no"`, so the placeholders can be kept that way:

```ts
const translate = async ({ lang, enValue, signal }: TranslateRequest) => {
  const kept: string[] = [];
  const html = enValue.replace(/\{[^{}]*\}/g, (placeholder) => {
    kept.push(placeholder);
    return `<span translate="no">${kept.length - 1}</span>`;
  });
  const response = await fetch(
    `https://translation.googleapis.com/language/translate/v2?key=${Bun.env.GOOGLE_API_KEY}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ q: html, source: "en", target: lang, format: "html" }),
      signal,
    },
  );
  const body = (await response.json()) as {
    data: { translations: { translatedText: string }[] };
  };
  return body.data.translations[0]!.translatedText.replace(
    /<span translate="no">(\d+)<\/span>/g,
    (_, at: string) => kept[Number(at)]!,
  );
};
```

This sketch keeps simple placeholders only; a message with a plural or a
tag needs the same care DeepL's adapter takes, or the checks refuse its
translation and the English shows.

## Limits

Calls to `translate` go through `limits`; every field is optional.

| Option | Default | |
|---|---|---|
| `concurrency` | 4 | requests in flight |
| `batchSize`, `batchCharacters` | 50, 10,000 | one `translateMany` batch, cut at whichever comes first |
| `perMinute` | none | requests a minute |
| `charactersPerDay` | none | characters of English sent a day (UTC); past it the text falls back until tomorrow, with one warning |
| `retries` | 3 | a failed request is tried again after an exponential backoff with jitter, or after the `retryAfterMs` (a number) its error carries; an error carrying `retryable: false` is not tried again, and opens the circuit at once |
| `timeoutMs` | 10,000 | one request; past it, it is aborted and counted as a failure |
| `cooldownMs` | 60,000 | once a request has spent its retries, no call for this long (the text falls back, one warning); also how long a refused translation waits |
| `collectMs` | 50 | how long keys met at render are collected before they are sent |

## Caching

| What | Kept for | Store key |
|---|---|---|
| a source's messages | `cache.ttl`, 10 minutes, then served stale while one reload runs | `i18n:src:<locale>` |
| a machine translation | `cache.machineTtl`, 30 days | `i18n:mt:<locale>:<first 16 hex digits of the SHA-256 of the English>` |
| messages in code | the instance's life | none |

- **Memory always**, per instance. **`cache.store`** is optional: anything
  with `get(key)` and `set(key, value, { ttl })`, where `value` is the
  plain record of JSON data it keeps (typed `object`), such as a
  `@bunnery/cache` cache, so translations survive a restart and are shared between
  instances. Whatever its `get` and `set` resolve with is accepted: the
  types `I18nStore<TGet, TSet>` and `I18nOptions` take it from the store
  given, and what `get` gives is checked before it is used.
- **Keyed by the English**: editing an English message translates it
  again, and a deploy that leaves it alone reuses the translation.
- The machine translations made in bulk are kept in memory only up to
  10,000 a locale; the store keeps them all.
- The hash costs about 13 µs a message on Bun 1.5.0 (`crypto.subtle`),
  once per English message.

## Waiting for a language

Text sent once, such as an e-mail or a job's output, cannot show a fallback
and change later, so it waits:

```ts
await i18n.ready("fr"); // its sources loaded, its keys translated (or given up on)
const text = i18n.forLocale("fr");
await mailer.send({ subject: text.t(MAIL.subject) });
```

`ready(locale, { catalogues, timeoutMs })` waits for the given catalogues'
keys (default: all of them). It never rejects because the translator
failed (the text falls back), only when `timeoutMs` (default
`cache.timeoutMs`) passes.

## Testing

`@bunnery/i18n/testing` runs on Bun:

- **`fakeTranslator(translate?)`** makes no request: each translation is the
  English with `"<lang>: "` before it, or what `translate` returns.
- **`memoryStore()`** is a store in memory with each value's time to live.
- **`runTranslatorConformance(translator, lang = "fr")`** registers
  `bun:test` tests that a translator adapter keeps plain text, an argument,
  a plural and a tag usable, answers a batch whole and in order, and rejects
  an aborted request. Run it against a recorded or fake service; against
  the real one only on purpose, since each run is billed.

## Pseudo-locales

```ts
import { pseudoMessages } from "@bunnery/i18n/pseudo";

const i18n = createI18n({
  catalogues: [CHECKOUT],
  locales: ["en", "en-XA", "ar-XB"],
  messages: {
    "en-XA": pseudoMessages(english, "en-XA"),
    "ar-XB": pseudoMessages(english, "ar-XB"),
  },
});
```

Two test languages made from the English with no translator, to see a page
in a language it does not have yet. `pseudoMessages(english, locale)` takes
the English by full key (what `bunnery-i18n extract` writes to `en.json`)
and returns the same keys:

- **`en-XA`** accents every letter, lengthens the text by about 40% and puts
  it between `⟦ ⟧`. Text on screen without the brackets is text the
  catalogues do not hold, and a clipped bracket is a layout that does not
  stretch.
- **`ar-XB`** keeps the English, written right to left, for a page whose
  layout must mirror.

Arguments, plurals, selects and tags are kept, so each pseudo-locale passes
the same checks as a translation. Each plural and ordinal also gains a
branch for every category the pseudo-locale's rules use that the English
lacks, a copy of its `other`: `ar-XB` is read as Arabic, so
`{count, plural, one {# item} other {# items}}` comes back with `zero`,
`two`, `few` and `many` branches too, and a count of 2 reads "2 items". `PSEUDO_LOCALES` is the two tags. The
entry is browser-safe.

## The command line

```sh
bunnery-i18n extract src/main.tsx                 # locales/en.json and en.notes.json
bunnery-i18n check src/main.tsx                   # every locales/<locale>.json against the English
bunnery-i18n types src/main.tsx --out src/messages.gen.ts
bunnery-i18n pseudo --locale en-XA                # locales/en-XA.json
bunnery-i18n translate --to fr --config i18n.config.ts
```

`bunnery-i18n` runs on Bun and reads an app's catalogues from its source,
with no TypeScript installed: it starts at the entries named and follows
their imports (relative ones, dynamic ones and the app's own package name),
and reads every `defineMessages("<namespace>", { … })` call it reaches. A
message's JSDoc is its note for translators. A call it cannot read (a
namespace or a message that is not a string literal, a value in
parentheses or `as const`, a spread) stops it, naming the file.

- **`extract <entry…> [--out dir] [--format json|ndjson]`** writes the
  English for translators: `en.json` (flat keys, ICU values) and
  `en.notes.json` (each key's note), or `en.ndjson`, one `{ key, message,
  note }` a line, which a source's `translate(stream, lang)` reads.
- **`check [<entry…>] [--locales dir]`** checks every `<locale>.json` in
  the directory against the English, read from the entries or else from
  `en.json`: a message missing or empty, a key the English does not have,
  an argument or a tag added or missing, a plural without a category the
  language uses for a count below 200 (the rule `createI18n()` holds
  translations to: French's `many`, which only a million takes, may be left
  out), a message that does not parse, and one past three times
  the English length (each read at its longest: one branch of each plural
  and select, so a language with more plural categories is not counted
  for writing them). With entries, a stale `en.json` is a problem too. It
  prints one line per problem and exits 1 when there is any. It also counts,
  per locale, the machine translations no one has changed since
  `translate` wrote them, which is not a problem.
- **`types <entry…> --out file`** writes `MessageKey`, the union of every
  key, and `MessageText`, one string per key, for a host's or a test's
  types.
- **`pseudo --locale en-XA|ar-XB [--locales dir]`** writes a pseudo-locale's
  file from `en.json`.
- **`translate [<entry…>] --to <locale> --config file [--locales dir]`**
  machine-translates the messages `<locale>.json` lacks, with the
  translator the config module's default export gives (`{ translate,
  limits? }`, the options `createI18n()` takes), and adds them to the file,
  keeping every message it already has. A translation that fails the checks
  is left out and named. It exits 1 when any message is left untranslated.
  Each one it adds is recorded in `<locale>.machine.json` (its text, the
  translator's name and when), so `check` can tell a machine's work from a
  person's: once a person changes a message, it is no longer counted.
  Review what it wrote before committing both files.

`--locales` and `--out` default to `./locales`. A wrong call exits 2 with
the usage.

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

## On a server

```ts
import { BunHttpAdapter } from "@bunnery/common";
import { i18nMiddleware, type I18nRequest } from "@bunnery/i18n/http";

const app = new BunHttpAdapter();
app.use(i18nMiddleware(i18n, { cookie: "lang" })); // the cookie is optional
app.get("/basket", (req: I18nRequest, res) => {
  res.send(req.t!(CHECKOUT.items, { count: 2 }));
});
```

- **`i18nMiddleware(i18n, { cookie })`** chooses each request's language:
  the reader's stored choice in the `cookie` when it names an offered
  locale, else the first offered one the `Accept-Language` header asks for,
  else the fallback. It sets `req.locale`, `req.t` and `req.text` (the
  locale's `LocaleText`), and `res.locals.locale` and `res.locals.t` for a
  view's template. With the router's cookie parsing off
  (`parseCookies: false`) there is no stored choice to read, and the header
  alone decides.
- **Every answer carries `Content-Language`**, and, when more than one
  locale is offered, `Vary: Accept-Language` (and `Cookie` with the
  option), so a cache keeps one copy per language.
- **`I18nRequest`** is the request type a handler names. Its members are
  optional, since a route cannot know that the middleware ran before it.
- **Per request** it reads the header and the cookie, which the instance
  remembers the answer for, and reuses the locale's text: nothing is built
  per request.

On Nest, served by @bunnery/nest's `BunHttpAdapter`, `I18nModule` of
`@bunnery/nest/i18n` installs this middleware, and `@Locale()` and `@Text()`
hand a handler the request's language and text
([its README](../nest/README.md#languages-i18nmodule)).

## Languages for a page

```ts
import { i18nRoutes } from "@bunnery/i18n/http";

app.use("/i18n", i18nRoutes(i18n, { authorize: (req) => true }));
```

`GET /i18n/<locale>.json` answers an offered locale's whole table: the
messages of the locale, its less specific tags and the fallback, from code,
a source and machine translation, with English left out (a page has it in
its catalogues). It has a strong `ETag`, `Cache-Control: no-cache`, `304`
and `HEAD`. A page's own instance loads it with a source function, so the
translator's key stays on the server:

```ts
const i18n = createI18n({
  catalogues: [CHECKOUT],
  locales: ["en", "fr"],
  messages: { fr: (lang, { etag }) => fetch(`/i18n/${lang}.json`, { headers: etag ? { "if-none-match": etag } : {} }) },
});
```

- **The first request for a locale waits for its source functions**; the
  keys still untranslated are then sent to the translator in the
  background, and a later request (the page revalidates) gets them.
- **`authorize`** decides who may read them; `false` answers `403`
  (`application/problem+json`, code `FORBIDDEN`). Default: anyone.
- A path it does not serve (a locale not offered, another method) goes on
  to the next handler.

## Translated error answers

```ts
import { translateProblems } from "@bunnery/i18n/http";

const PROBLEMS = defineMessages("problems", {
  NOT_FOUND: "Not found",
  NOT_FOUND_detail: "Nothing is at {instance}",
});
const i18n = createI18n({ catalogues: [CHECKOUT, PROBLEMS], messages });
app.use(i18nMiddleware(i18n));
app.use(translateProblems(i18n, PROBLEMS));
```

- **By code, never by text.** On an answer of status 400 or more whose type
  is JSON (`application/json` or `application/problem+json`) and whose body
  has a `code` the catalogue has, the code's message replaces `title` (or,
  without one, a string `error`), and `<code>_detail`'s replaces `detail`.
  `code` is kept, so a client still acts on it.
- **The answer's own members are the arguments**: `{instance}` above is the
  problem's `instance`. So are the strings, numbers and booleans of its
  `context` and `params` objects, where @bunnery/jobs' and
  @bunnery/security's problems put the values their detail names:
  `"Aucune file nommée {queue}"` reads `context.queue`, and `"No {kind}
  named {id}"` reads `params.kind` and `params.id`. Nested objects and
  arrays in them are not arguments, and a top-level member wins over one of
  theirs with the same name.
- **The language** is `req.locale` after `i18nMiddleware`, else the one the
  `Accept-Language` header asks for. A translated answer carries
  `Content-Language`, the adapter's own error answers (from
  `setErrorHandler` or the final error page) included. Only an error answer
  that a transform registered before it already replaced is translated as
  it streams, after its headers are sent, and so has none.
- **Left alone:** an answer with no known code, a success, a stream, a body
  that is not JSON, and one over 64 KB.
- **The catalogue must be one of the instance's**, so `checkMessages()` and
  machine translation cover its keys; otherwise it throws a `TypeError`.
- Register it after middleware that encrypts or signs bodies; it runs
  before `compression()` whatever the order.

## In React

`@bunnery/i18n/react` gives a React 19 tree an instance's text in one
locale. `I18nProvider` sits above the components; `useText(catalogue)`,
`useFormat()` and `useLocale()` read it.

```tsx
import { I18nProvider, useLocale, useText } from "@bunnery/i18n/react";

function Basket({ count }: { count: number }) {
  const t = useText(CHECKOUT);
  return <p>{t("items", { count })}</p>; // "2 articles" in French
}

function LanguagePicker() {
  const { locale, locales, setLocale } = useLocale();
  return (
    <select value={locale} onChange={(event) => setLocale(event.target.value)}>
      {locales.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
    </select>
  );
}

<I18nProvider i18n={i18n} locale={serverLocale} storageKey="lang" root={document.documentElement}>
  <Basket count={2} />
  <LanguagePicker />
</I18nProvider>;
```

- **`t(key, args)`** takes a key of the catalogue, without its namespace,
  typed from the English as `text.t` is. A message with tags is
  `t.rich("terms", { link: (children) => <a href="/terms">{children}</a> })`,
  which returns nodes.
- **The locale** is the reader's stored choice (with `storageKey`, kept in
  `localStorage` by `setLocale()`) when the instance offers it, else
  `locale`, else the first offered one the browser's languages ask for.
  `setLocale("auto")` forgets the stored choice. A switch renders in a
  transition.
- **`root`** gets the locale's `lang` and `dir`, such as the page's
  `<html>` element.
- **Text that arrives later re-renders it**: a source that loads, a machine
  translation of a missing message. Until then a component shows the
  fallback, English at the end.
- **Outside a provider** the hooks give English, and `useLocale()` English
  alone.

@bunnery/ui's screens take the same instance as their `i18n` option (each
UI's server function, mount and embed): they then offer its locales, show
what its sources load for their keys, and machine-translate the text a
locale lacks through its translator, limits and cache. Their keys join the
instance's, so a source's `english()` lists them. By default a UI asks the
translator only for the text a reader's screen shows (its
`machineTranslation` option: `"on-demand"`, `"ahead"` for the whole UI at
once, or `"off"`).

## What it exports

| Entry | Runs in | What |
|---|---|---|
| `@bunnery/i18n` | a browser, Bun | `createI18n`, `defineMessages`, `checkMessages`, `canonicalLocale`, `parseAcceptLanguage`, `localeDirection`; the types `I18n`, `I18nOptions`, `LocaleText`, `MessageCatalogue`, `EnglishEntry`, `EnglishStream`, `MessagesSource`, `SourceHelpers`, `MachineTranslator`, `TranslateRequest`, `I18nStore` |
| `@bunnery/i18n/http` | Bun, with `@bunnery/common` | `i18nMiddleware`, `i18nRoutes`, `translateProblems`; the type `I18nRequest` |
| `@bunnery/i18n/react` | a browser, with React 19 | `I18nProvider`, `useText`, `useFormat`, `useLocale` |
| `@bunnery/i18n/deepl` | a browser, Bun (keep the key on a server) | `deeplTranslator` |
| `@bunnery/i18n/llm` | a browser, Bun | `llmTranslator` |
| `@bunnery/i18n/pseudo` | a browser, Bun | `pseudoMessages`, `PSEUDO_LOCALES` |
| `@bunnery/i18n/testing` | Bun | `fakeTranslator`, `memoryStore`, `runTranslatorConformance` |
| the `bunnery-i18n` command | Bun | `extract`, `check`, `types`, `pseudo`, `translate` |

## Browser safety and tree-shaking

The root entry reaches no `node:*` or `bun` module and no other package;
`@bunnery/i18n/http` imports only `@bunnery/common`'s types.
`package.json` declares `"sideEffects": false`, and a test holds it true: an
app that only negotiates a language bundles to under 1 KB, without the
message parser, and one that makes an instance to under 32 KB (12 KB
gzipped), with no test helper, no server middleware and no React provider. A
component that only reads its text with `useText` carries the hooks, not the
provider. Each translator adapter bundles without the other or an instance:
DeepL's under 10 KB minified (4.3 KB gzipped), the language model's under
3 KB.
