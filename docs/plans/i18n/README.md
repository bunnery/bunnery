# @bunnery/i18n: localisation as a battery — plan

Researched 2026-12-24, on develop `e31ce484` (the localisation core of
#1236 merged; #1240, I18N-2, in its full check). **Approved 2026-12-24**: the maintainer accepted all
18 recommendations of §17 and every name in §18, to be built for 4.4.0 (N4,
N7 and N10 may slip to 4.4.x); in `translate({ lang, message, enValue })`,
`message` is the message's key (Q4); the speed bench runs once on the moved
core (Q16). The maintainer's decisions behind it
(2026-12-24, relayed by the coordinator):

- localisation becomes a package of its own, **`@bunnery/i18n`**, planned now
  and **built for 4.4.0** ("Plan and build in 4.4.0");
- async translations are built **once, in this package**, not first in
  @bunnery/ui ("Wait for the @bunnery/i18n plan");
- their design is the one in #1245's last comment: `messages[lang]` takes an
  object, JSON or `async (lang, { translate }) => messages`, where
  `translate(englishStream, lang)` translates the whole English catalogue
  read as a stream; and an app-supplied `translate: async ({ lang, message,
  enValue }) => string`, called on demand for a missing key, is the engine
  behind it ("Yes, as described");
- what is translated on demand is kept **in memory, plus an optional store**
  ("Memory, plus an optional store").

### Contents

- [0. How to read this plan](#0-how-to-read-this-plan)
- [1. Summary](#1-summary)
- [2. What exists today](#2-what-exists-today)
- [3. The package](#3-the-package)
- [4. The core API](#4-the-core-api)
- [5. On the server](#5-on-the-server)
- [6. Async sources, machine translation and caching](#6-async-sources-machine-translation-and-caching)
- [7. Translator adapters](#7-translator-adapters)
- [8. The React binding](#8-the-react-binding)
- [9. The command line](#9-the-command-line)
- [10. Packaging](#10-packaging)
- [11. @bunnery/ui on the package](#11-bunneryui-on-the-package)
- [12. Tests](#12-tests)
- [13. Pull requests, sizes and order](#13-pull-requests-sizes-and-order)
- [14. Effect on the other plans](#14-effect-on-the-other-plans)
- [15. Risks](#15-risks)
- [16. What this plan could not verify](#16-what-this-plan-could-not-verify)
- [17. Open questions](#17-open-questions)
- [18. Names needing approval](#18-names-needing-approval)

## 0. How to read this plan

| Mark | Meaning |
|---|---|
| **[S]** | Read in this repository's source at `e31ce484` (or #1240's tree where it says so) |
| **[M]** | Measured by a probe in [`evidence/`](evidence/README.md) that can be re-run |
| **[I]** | Inference: a claim to test, not a finding |
| **[U]** | Unverified: nothing may rest on it |
| **[D]** | A design decision this plan proposes |

The words are [the @bunnery/ui localisation plan's](../bun-ui/i18n.md) §0:
a **message** is one piece of text with its arguments, a **catalogue** a set
of messages under their keys, a **locale** a BCP 47 tag. New here: a
**source** is what `messages[lang]` holds (an object, JSON, or a function);
**machine translation** is text a `translate` function produced; the
**formatter** is what turns a key and its arguments into text for one locale
(the kit calls it `Translator` today; this plan renames it publicly so it is
not confused with machine translation, §4.3).

## 1. Summary

### 1.1 The answer

`@bunnery/i18n` is the message layer @bunnery/ui's kit already has, moved
out so any bunnery app can use it, plus what an app needs beyond the UIs:

1. **The browser-safe core, moved, not rewritten** [D]: the ICU subset
   parser, the formatter with its lookup layers, negotiation, direction and
   isolation, the `Intl` formatters, `checkMessages`, the type-level argument
   parser and the pseudo-locales. It is 11,314 B minified and 4,576 B
   gzipped as a whole; the formatter alone 9,112 / 3,717; negotiation alone
   877 / 504 (intl-messageformat: 34,243 / 9,999 under the same bundler)
   [M: `evidence/size.out.txt`]. It formats a message in 497 ns against
   intl-messageformat's 1,626 ns (Q14, run once at a load of about 33). It
   has no dependency.
2. **`createI18n()`**, one object an app makes once: its catalogues, its
   locales, its sources, its machine translator and its cache, giving a
   formatter per locale (`i18n.forLocale("fr").t(…)`) [D].
3. **Async sources and machine translation**, as decided (§6): an object,
   JSON or an async function per language; a per-message `translate` called
   for a missing key; a bulk `translate(englishStream, lang)` over it that
   reads the English as a stream; memory with a TTL and stale-while-refresh,
   and an optional store that a `@bunnery/cache` cache fits with no import
   between the packages [M: `evidence/store-shape.probe.ts`]. Every result is
   checked against its English before it is used; a failure keeps the last
   good copy, then falls back to English.
4. **On the server** (§5): `i18nMiddleware()` for @bunnery/common
   (`req.locale`, `req.t`, `Vary`, `Content-Language`, the views' locals), a
   problem transform that translates error answers by their `code`, an
   `./i18n` entry in @bunnery/nest, and `ready()` for e-mails and jobs, which
   cannot show a fallback and swap it later.
5. **A React binding** (`./react`, §8): the kit's provider and hooks, moved.
6. **A command line** (§9), `bunnery-i18n extract | check | types | pseudo |
   translate`, generalised from @bunnery/ui's `scripts/i18n.ts`.
7. **Translator adapters** (§7): DeepL and a generic LLM adapter as entries;
   Google as a documented example.

@bunnery/ui then depends on it and keeps every public name it has (§11).

### 1.2 The decisions proposed

| # | Decision | Where |
|---|---|---|
| D1 | Move the core as it is, with its tests and the differential test; @bunnery/ui depends on the package and re-exports what it exports today | §3, §11 |
| D2 | One app-level object, `createI18n()`, owns catalogues, sources, the machine translator and the cache | §4.1 |
| D3 | The formatter is `LocaleText` (`t`, `rich`, `format`), never called a translator | §4.3 |
| D4 | A missing key renders its fallback at once and is translated in the background; `ready()` waits, for e-mails and jobs | §6.4 |
| D5 | The English stream is NDJSON of `{ key, message, note? }`, or an async iterable of the same; batched by count and characters | §6.3 |
| D6 | Every loaded or machine-translated message passes the English's argument, tag and plural checks before use; a failure is never cached as good | §6.6 |
| D7 | Machine translations are cached by locale and a hash of their English, so a changed English is translated again and an unchanged one never | §6.7 |
| D8 | The store is structural (`get`/`set` with a `ttl`): a `@bunnery/cache` cache fits, and neither package imports the other | §6.7 |
| D9 | Machine translation runs on the server only by default; a browser loads a language's JSON from `i18nRoutes()` | §6.9 |
| D10 | Errors are translated by `code`, never by matching the server's English text | §5.3 |
| D11 | Nest support lives in @bunnery/nest's `./i18n`, as its `./cache` and `./security` do | §5.4 |
| D12 | DeepL and a generic LLM adapter ship as entries; Google as an example | §7 |

### 1.3 Cost

About **15.5 agent-days** in eleven PRs (§13); with three agents after the
first two PRs, about 7 to 8 working days [I]. It fits 4.4.0 only if it
starts once #1240 merges and the questions of §17 are answered first.

## 2. What exists today

### 2.1 The core, in @bunnery/ui's kit [S]

| File | Lines | What |
|---|---|---|
| `lib/kit/browser/i18n/parse.ts` | 462 | The ICU subset parser (`parseMessage`, `messageShape`, `printMessage`) |
| `lib/kit/browser/i18n/translate.ts` | 381 | `createTranslator`: layers, isolation (U+2068/2069), plural and select, rich tags |
| `lib/kit/browser/i18n/locale.ts` | 147 | `canonicalLocale`, `parseAcceptLanguage` (8 tags, 512 characters), `lookupLocale` (RFC 4647 lookup), `localeChain`, `localeDirection` |
| `lib/kit/browser/i18n/formats.ts` | 209 | `createFormats`: number, date, relative time, list, bytes, durations over cached `Intl` objects |
| `lib/kit/browser/i18n/check.ts` | 199 | `messagesProblems`, `resolveMountLocale`, `offeredLocales` |
| `lib/kit/browser/i18n/pseudo.ts` | 137 | `en-XA`, `ar-XB`, `pseudoCatalogue` |
| `lib/kit/browser/i18n/types.ts` | 277 | `UiMessages`, `UiLocaleOptions`, `UiI18nConfig`, the type-level `MessageArgs`, `MessageTags`, `RichArgs` |
| `app/kit/i18n/define.ts` | 52 | `defineMessages(namespace, english)` |
| `app/kit/i18n/context.ts` | 197 | `useText`, `useFormat`, `getText`, the locale controller |
| `app/kit/i18n/provider.tsx` | 392 | `I18nProvider` (React 19: `use`, `Suspense`, `startTransition`) |
| `lib/kit/language.ts` (#1240) | 143 | `createUiLanguage`: negotiation per request, the shell's messages, the `<basePath>/i18n/<locale>.json` files with a strong ETag |
| `scripts/i18n.ts` (#1240) | 642 | `gen`, `check`, `extract`, `lint` over the catalogues a UI reaches |

Only the UIs use it, through their options (`locale`, `fallbackLocale`,
`locales`, `messages`) and the `/<ui>/browser` key types and
`checkMessages`. `defineMessages`, `useText` and the provider are internal to
@bunnery/ui.

### 2.2 Speed and size [M]

- **Size**: see §1.1. A server app that only negotiates pays 504 B gzipped.
- **JIT**: 497 ns a message against intl-messageformat's 1,626 ns; a 50-row
  page 0.099 ms against 0.325 ms (Q14, @bunnery/ui's `i18n-bench.ts`, run
  once on 2026-12-24 at a load of about 33, so the absolute figures are
  noisy; the ratio is what the run was for).
- **Compiled `--aot`**: on a driver that negotiates a header, makes a
  formatter and formats one plural message, `bun check --aot --explain`
  reports 75% of property accesses at full speed (60 of 80), **no warnings**,
  and 19 notes [M: `evidence/aot-explain.out.txt`]. Most notes are the
  arguments record read by a name known only at run time
  (`args[each.text]`, `translate.ts:281–300`), which is inherent to a message
  whose argument names are data; the rest are the parser's `word()` result.
  None is on a path that runs per request once a message is parsed (parsed
  messages are cached), so this plan proposes no change for them [I].

### 2.3 What is missing for an app

- No server negotiation outside the UIs' own router; no `req.locale`.
- No way to translate an app's own error answers.
- Messages only as static objects; no loading, caching, refresh or machine
  translation (#1245).
- No public React binding and no command line outside @bunnery/ui's scripts.

## 3. The package

### 3.1 Entries [D]

| Entry | Runs in | Needs | What |
|---|---|---|---|
| `.` | browser, Bun | nothing | `createI18n`, `defineMessages`, `LocaleText`, `checkMessages`, negotiation, direction, formats, the types |
| `./react` | browser | `react` (optional peer, `>=19`) | `I18nProvider`, `useText`, `useFormat`, `useLocale` |
| `./http` | Bun | `@bunnery/common` (optional peer) | `i18nMiddleware`, `i18nRoutes`, `translateProblems` |
| `./pseudo` | browser, Bun | nothing | `pseudoMessages`, `PSEUDO_LOCALES` |
| `./deepl` | Bun, browser-safe code | nothing (`fetch`) | `deeplTranslator` |
| `./llm` | Bun, browser-safe code | nothing | `llmTranslator` (the app passes its own completion function) |
| `./testing` | Bun | nothing | `fakeTranslator`, `memoryStore`, `runTranslatorConformance` |
| `bunnery-i18n` (bin) | Bun | nothing | §9 |

Nest is in @bunnery/nest's `./i18n` (D11, §5.4). The cache store needs no
entry (D8).

- **No dependency.** @bunnery/common, React and @bunnery/cache are optional,
  each needed only where an entry names it, so the root stays at the sizes of
  §2.2 in a browser bundle.
- `engines.bun >=1.4.2` and the optional `@types/bun >=1.4.2` peer, like
  every package. The browser entries use only `Intl`, `fetch`,
  `TextDecoderStream` and `crypto.subtle.digest` (§6.7).

### 3.2 What moves and what stays [D]

| Moves to @bunnery/i18n | Stays in @bunnery/ui |
|---|---|
| `parse.ts`, `translate.ts`, `locale.ts`, `formats.ts`, `pseudo.ts`, `check.ts`'s `messagesProblems`, the type-level parser in `types.ts` | `resolveI18n` (the UIs' option checks), `UiI18nConfig`, `UiLocaleOptions`, `UiMessages` (re-shaped over the package's types, names kept) |
| `defineMessages`, `useText`, `useFormat`, `getText`, `I18nProvider`, the controller | the kit's `LocalePicker` and its CSS, `useUiRoot` (the provider takes `root` instead, §8) |
| The `Accept-Language` negotiation of `language.ts` | the shell, the locale chunks, the per-UI `messages.gen.ts`, the guards |
| `scripts/i18n.ts`'s extract, check and pseudo logic, as the CLI | the UI-specific generation (`gen:messages` calls the CLI) |

The kit's files become re-exports of the package, so the UIs' screens and
the sign-in UI's UA-4 keep importing from `app/kit/i18n` unchanged (§13.2).

## 4. The core API

### 4.1 `createI18n` [D]

```ts
import { createI18n, defineMessages } from "@bunnery/i18n";

export const CHECKOUT = defineMessages("checkout", {
  /** The total line under the basket. */
  total: "Total: {amount, number, ::currency/EUR}",
  items: "{count, plural, one {# item} other {# items}}",
});

export const i18n = createI18n({
  catalogues: [CHECKOUT],            // the English, its keys and argument types
  locales: ["en", "fr", "de", "es"], // offered; "en" is always offered
  fallbackLocale: "en",
  messages: {
    fr: frMessages,                                     // an object
    de: await Bun.file("locales/de.json").text(),       // JSON
    es: async (lang, { translate, english }) => translate(english(), lang), // a source (§6)
  },
  translate: deeplTranslator({ apiKey: Bun.env.DEEPL_API_KEY! }),          // §6.2, §7
  cache: { ttl: 10 * 60_000, store: cache },           // §6.7, optional
});
```

- `catalogues` makes the keys known: `messages` is typed against them
  (a mistyped key or an argument the English lacks does not compile, as the
  UIs' `messages` already are), the CLI extracts them, and the bulk
  translator reads them.
- Checked when it is made: tags, `fallbackLocale` in `locales`, every static
  message against its English (the UIs' `resolveI18n` rules); a problem
  throws a `TypeError` naming the locale and the key. Sources and machine
  translations are checked when they arrive (§6.6).
- `i18n.close()` stops timers and aborts loads in flight.

### 4.2 Choosing a locale [D]

```ts
i18n.negotiate(req.headers.get("accept-language"));   // "fr", or the fallback
i18n.negotiate(header, { stored: cookieValue });       // a stored choice wins when offered
localeDirection("ar");                                 // "rtl"
```

The rules are the kit's [S: `locale.ts`]: RFC 4647 lookup, at most 8 tags
and 512 characters read, `q=0` and below 0.1 ignored, `*` ignored.

### 4.3 Formatting: `LocaleText` [D]

```ts
const text = i18n.forLocale("fr");     // cached: one per locale, never per request
text.t(CHECKOUT.items, { count: 3 });  // "3 articles"
text.rich(CHECKOUT.terms, { link: (s) => <a href="/terms">{s}</a> });
text.format.number(1234.5);            // the Intl formatters (§2.1)
text.locale; text.dir;                 // "fr", "ltr"
```

`t` takes a catalogue entry, whose key and English it carries, so the
arguments are typed from the English at the call (the type-level parser,
[S: `types.ts:174`]). A string key (`text.t("checkout.items", …)`) is
accepted for templates, untyped. `forLocale()` returns one object per
locale, of one shape, reused by every request: no allocation per request,
which the AOT guidance asks for.

### 4.4 Checking [D]

`checkMessages(catalogues, messages)` returns every problem as a sentence
(an unknown key, an argument or tag the English lacks, a missing plural
category for that locale, a parse error), the same text the server throws.
The UIs' per-UI `checkMessages` (#1240) become this function bound to their
key types.

## 5. On the server

### 5.1 `i18nMiddleware` for @bunnery/common [D]

```ts
import { i18nMiddleware } from "@bunnery/i18n/http";
app.use(i18nMiddleware(i18n, { cookie: "lang" }));   // the cookie is optional
app.get("/basket", (req, res) => res.send(req.t(CHECKOUT.items, { count: 2 })));
```

- Sets `req.locale` (a tag), `req.t` and `req.text` (the locale's
  `LocaleText`), and `res.locals.locale`/`res.locals.t` for the view
  engines (@bunnery/common's `views.ts` merges `res.locals` into a
  template's locals [S: `views.ts:18`]).
- Adds `Vary: Accept-Language` (and `Cookie` when a cookie is read) when
  more than one locale is offered, and `Content-Language` on the answer.
- Typed like @bunnery/auth's `req.session`: an `I18nRequest` type the
  handler names, or the generated overloads' request once a middleware
  shape exists for it [I].
- Per request: one header parse (bounded, §4.2) and a `Map` lookup; no
  closure is made, since `req.t` is the cached `LocaleText`'s bound `t` [D].

### 5.2 `i18nRoutes`: languages for the browser [D]

`app.use("/i18n", i18nRoutes(i18n, { authorize }))` serves
`/i18n/<locale>.json`: the locale's whole table, static, loaded and
machine-translated, with a strong ETag, `Cache-Control: no-cache`, 304 and
`HEAD`. It is @bunnery/ui's route of #1240 generalised, and the way a browser
gets machine translations without holding a translator's key (D9).

### 5.3 Translated error answers [D]

`app.use(translateProblems(i18n, PROBLEMS))` registers a response transform
(`res.addResponseTransform(t, { errors: true })` [S: `BunResponse.ts:255`])
that, on a JSON or `application/problem+json` answer carrying a `code` the
catalogue `PROBLEMS` has, replaces `title`/`detail` (or `error`) with the
request locale's text, keeps `code` unchanged and sets `Content-Language`.

- **By code, never by text** (D10): the UIs' plan decided the same for
  their API errors (its §6.1). An answer without a known code is left alone.
- @bunnery/common's own English (`{ error: "Validation failed", issues }`
  [S: `BunValidate.ts:1082`]) gains a code only by a change to
  @bunnery/common (§14). The issues' messages come from the schema library
  (zod and valibot have their own locales); this plan does not translate
  them [I].
- The domain packages' problem codes (@bunnery/security's, @bunnery/jobs')
  can each ship a catalogue later (§14), so an app translates them by adding
  the catalogue.

### 5.4 Nest [D]

@bunnery/nest's `./i18n`: `I18nModule.forRoot({ i18n, cookie? })` installs
§5.1 and §5.3 on the Bun adapter, `@Locale()` injects the request's tag and
`@Text()` its `LocaleText`; the module exports the instance under an
injection token. It is a thin layer over `./http`, never a second
implementation, as @bunnery/nest's `./encryption` is over its package.

### 5.5 E-mails, templates and jobs [D]

These cannot show a fallback now and swap it later, so they wait:

```ts
await i18n.ready("fr");                 // the source loaded, missing keys translated (or given up on)
const text = i18n.forLocale("fr");
await mailer.send({ subject: text.t(MAIL.subject), html: render(template, { t: text.t }) });
```

- `ready(locale, { catalogues?, timeoutMs? })` resolves when the locale's
  source has loaded and every key of the given catalogues has a translation
  or has failed; it never rejects on a translator failure (the text falls
  back), only on `timeoutMs`, which defaults to the cache's `timeoutMs` [D].
- A job stores the recipient's locale in its data and calls `ready()` in its
  processor; nothing in @bunnery/jobs changes.

## 6. Async sources, machine translation and caching

### 6.1 What `messages[lang]` takes [D]

```ts
type MessagesSource<K extends string> =
  | Partial<Record<K, string>>                         // an object
  | string                                             // JSON text of the same
  | ((lang: string, helpers: SourceHelpers<K>) => Promise<Partial<Record<K, string>> | string>);

interface SourceHelpers<K extends string> {
  /** The English of every catalogue, as a stream (§6.3). */
  english(): EnglishStream;
  /** Translates a stream of English into `lang` with the app's `translate` (§6.2), batched and limited (§6.5). */
  translate(english: EnglishStream, lang: string): Promise<Partial<Record<K, string>>>;
  /** Aborted when the instance closes or the load times out. */
  signal: AbortSignal;
  /** The ETag the last successful load returned, for a conditional request. */
  etag?: string;
}
```

- An object or JSON is read once, checked and kept.
- A function is called on first need of that locale, then again when its
  entry is stale (§6.7), one call at a time per locale. It may return
  `{ notModified: true }` after a conditional request, keeping the copy
  [D]. A URL is not a form of its own: `async () => (await fetch(url)).json()`
  is one line (§17 Q3).
- **Layering** for a key in `fr`: the static `messages.fr` (an object or
  JSON), then what the source function returned, then machine translations,
  then the built-in catalogues of a package (a UI's languages), then the same
  for `localeChain` (`pt-BR` → `pt`), then `fallbackLocale`, then English.
  A host still pins one string in code over everything loaded.

### 6.2 The per-message `translate` [D]

```ts
createI18n({
  translate: async ({ lang, message, enValue, note, signal }) => myService.translate(enValue, lang, { signal }),
});
```

- Named as decided: `lang`, `message` (the key, `"checkout.items"`) and
  `enValue` (its English). This plan adds `note` (the English's JSDoc, which
  tells a translator what `{count}` is) and `signal` (§17 Q4).
- It may be a plain function, or an object `{ translate, translateMany?,
  name }` (an adapter, §7): `translateMany` takes a batch and returns the
  texts in order, which paid services price and limit better than one call a
  string [U: per service].
- Called only for keys no layer has in that locale (or its chain); never for
  English.

### 6.3 The bulk helper and the English stream [D]

`translate(english, lang)` from the source helpers reads the English as a
stream and fills the language through the per-message translator, so a large
catalogue is never held twice (the English and its translation):

- **The stream** is `AsyncIterable<EnglishEntry>` or a
  `ReadableStream<Uint8Array>` of **NDJSON**, one `{ "key": …, "message": …,
  "note"?: … }` a line. NDJSON reads line by line from a file
  (`Bun.file("en.ndjson").stream()`), an HTTP body or the CLI's output
  (`bunnery-i18n extract --format ndjson`), and needs no parser state beyond
  one line. `english()` gives the app's own catalogues as an async iterable,
  generated from `catalogues` without building a copy.
- **Batches** are cut by count (`batchSize`, 50) and by characters
  (`batchCharacters`, 10,000), whichever comes first, then sent to
  `translateMany` (or `translate` per entry with the concurrency of §6.5).
  At most `concurrency` batches are in flight, so memory holds at most that
  many batches of English.
- **Results** go to the cache (§6.7) as they arrive, so a failure half-way
  keeps the half done; a second run asks only for what is missing.
- **Size today** [I]: the UIs' English is about 3,300 strings (the UIs'
  plan §2.1); at 40 to 80 characters each that is 130 to 260 KB, which memory
  does not notice. The stream matters for an app's larger catalogues and for
  services that cap a request's size, not for the UIs.

### 6.4 On demand, at render [D]

A key a locale lacks, met while rendering:

1. renders its fallback at once (the chain, then English), so no request or
   frame waits on a paid service;
2. joins a queue, deduplicated by locale and English (§6.7), collected for
   `collectMs` (50 ms) into batches;
3. once translated and checked, is cached and announced: `i18n.subscribe()`
   listeners run, so the React provider re-renders with the new text, and the
   next server request gets it.

`ready()` (§5.5) is the waiting form, for text that is sent once.

### 6.5 Limits toward a paid translator [D]

| Option (`limits`) | Default | Why |
|---|---|---|
| `concurrency` | 4 | requests in flight to the translator |
| `batchSize`, `batchCharacters` | 50, 10,000 | one request's size, under common service caps [U] |
| `perMinute` | none | requests a minute, when the plan's quota needs it |
| `charactersPerDay` | none | a spending cap: past it, nothing more is sent that day and the text falls back, logged once |
| `retries` | 3 | on a retryable failure, with exponential backoff and jitter, honouring a `retryAfterMs` the adapter reports (a 429's `Retry-After`) |
| `timeoutMs` | 10,000 | one request; past it the call is aborted and counted as a failure |

A failing translator opens a circuit: after `retries` failures in a row, no
call for `cooldownMs` (60 s); the text falls back meanwhile, and one log line
says so per streak, not per key [D].

### 6.6 Checking what arrives [D]

Every message from a source or a translator goes through the core's checks
against its English before it is used or cached: it parses, its arguments and
tags are the English's, and it has the plural categories its locale uses
(`Intl.PluralRules`). A message that fails is dropped (its fallback shows),
logged once per key and locale with the problem, and **not cached as good**,
so a broken service response cannot stick for 30 days; it is retried after
`cooldownMs`. A source that returns something that is not an object of
strings keeps the last good copy whole.

The output of a machine translator is text: the UIs render it as text nodes,
and only the English's tags can become elements (the parity check), so a
translation cannot inject markup [I].

### 6.7 Caching [D]

| What | Key | Fresh for | Then |
|---|---|---|---|
| A source's result | `i18n:src:<locale>` | `cache.ttl` (10 min) | served stale while one refresh runs; a failed refresh keeps it |
| A machine translation | `i18n:mt:<locale>:<sha-256 of the English, 16 hex>` | `cache.machineTtl` (30 days) | translated again on next use |
| An object or JSON | — | for the instance's life | — |

- **Memory always**, per instance. **The store, optional**: anything with
  `get(key)` and `set(key, value, { ttl })`. A `@bunnery/cache` cache is
  assignable to it, checked by the compiler with no import between the two
  packages [M: `evidence/store-shape.probe.ts`; the negative control fails
  with TS2741], so it persists across restarts and is shared between
  instances, and its own stale and error windows apply.
- Keyed by the English's hash (D7): editing an English string translates it
  again; a deploy that leaves it alone reuses the translation, across
  instances when the store is shared.
- `refreshInterval` (off) reloads every offered locale's source on a timer;
  `i18n.refresh(locale?)` does it on demand (#1245's `refreshMessages`).
- The hash uses `crypto.subtle.digest` (browser and Bun) on the server path
  once per English string, cached; the browser rarely needs it (D9) [I].

### 6.8 Marked as machine translation [D]

Each cached machine translation records `{ value, source: "machine",
translator: <adapter name>, at }`. Nothing on the page marks it by default;
`i18n.provenance(locale, key)` reads it, `i18nRoutes` can include a
`machine` list for a review tool, and `bunnery-i18n check` reports each
locale's machine share. A human translation in `messages` always wins over a
machine one (§6.1) (§17 Q7).

### 6.9 In the browser [D]

`createI18n` runs in a browser too (the root is browser-safe), with memory
only. By default a browser gets machine translations from the server's
`i18nRoutes` (D9): a translator's key never reaches the page, and a visitor
cannot run up the bill by requesting keys. An app that wants on-demand
translation in the browser passes a `translate` that calls its own API.

## 7. Translator adapters

| Adapter | Ship as | Why |
|---|---|---|
| **DeepL** | `./deepl`: `deeplTranslator({ apiKey, endpoint?, formality?, glossaryId? })` | One REST call for a batch, tags kept when asked to treat the text as XML, free and paid endpoints [U: to read in DeepL's API docs when built]. The adapter turns ICU placeholders into tags it keeps and back, and the §6.6 check catches what it breaks |
| **An LLM** | `./llm`: `llmTranslator({ complete, name })` | The app passes its own completion function (any provider, any SDK), so the package depends on none. The adapter writes the prompt (keep `{…}` and `<…>` exactly, keep plural branches, one JSON array out) and parses the answer; §6.6 rejects what does not match |
| **Google Cloud Translation** | an example in the docs | Similar in shape to DeepL; an example costs nothing to maintain, and a second REST adapter can follow on demand |

All three are exercised against `./testing`'s `runTranslatorConformance`
with a recorded fake of the service, never a live paid call in CI [D].

## 8. The React binding

`./react` moves the kit's provider and hooks [S: `app/kit/i18n/`]:

- `I18nProvider` takes an `i18n` instance (or the kit's config, for the
  UIs), the `locale`, an optional `storageKey` for the reader's choice, and
  an optional `root` element on which it sets `lang` and `dir` (the kit
  passes its own root; it reads `useUiRoot` today).
- `useText(catalogue)`, `useFormat()`, and `useLocale()` (`{ locale, dir,
  locales, setLocale }`) for a host's own language picker.
- It subscribes to the instance, so on-demand translations appear (§6.4).
- `react >=19`: the provider uses `use` and `startTransition` [S].

## 9. The command line

`bunnery-i18n` (a `bin` of the package, Bun only), generalised from
@bunnery/ui's `scripts/i18n.ts` (#1240):

| Command | What |
|---|---|
| `extract <entry…> [--out dir] [--format json\|ndjson]` | the English of every `defineMessages` catalogue the entries reach, with each message's JSDoc as its note |
| `check [--locales dir]` | every translation file against the English: missing, empty, arguments, tags, plural categories, parse errors, length; the machine share (§6.8) |
| `types <entry> --out file` | the key union and text type of the catalogues an entry reaches (what @bunnery/ui's `messages.gen.ts` is) |
| `pseudo --locale en-XA\|ar-XB` | a pseudo-locale file, to check layout |
| `translate --to fr [--config file]` | the bulk translator of §6.3 into a file, for a human to review and commit |

@bunnery/ui's `gen:messages` and `i18n:*` scripts then call it.

## 10. Packaging

- **`exports`**: §3.1's entries, each `{ "@bunnery/source", "types",
  "default" }`, plus the `./lib/*` keys of the recipe (CLAUDE.md,
  "Packaging types"); `files: ["dts", "lib", "bin"]`.
- **`sideEffects: false`**, proved by `__tests__/treeShaking.test.ts`: an
  app importing `negotiate` alone stays under 1 KB and carries no parser; one
  importing `createI18n` carries no `./react`, no adapter and no pseudo
  code; negative controls on a copy with the field removed.
- **Budget**: the root's measured bytes (§2.2) as a row, raised only
  deliberately, as @bunnery/ui's budgets are.
- **Entry isolation**: the root, `./react`, `./pseudo`, `./deepl` and
  `./llm` reach no `node:*`, `bun` or @bunnery/common; `./http` is Bun only.
- **JIT and `--aot`**: the Q14 figures are the baseline; one run of the
  same bench on the moved core confirms no regression (a speed run, so it
  needs the maintainer's yes, §17 Q16). `./http` goes in
  `scripts/aot-explain.ts`'s `REQUEST_ENTRIES`, with a driver like
  `evidence/aot-driver.ts`.
- **Consumer check**: every entry; `./react` with `peers: ["react"]`,
  `./http` with `peers: ["@bunnery/common"]`; the browser entries also
  under `browser`.
- **Publishing**: everything `docs/releasing.md`'s "A new package" lists
  (version, `publishConfig.access`, `files`, `sideEffects`, the copied
  `build-declarations.ts` and `tsconfig.build.json`, `typescript-7`, a
  `LICENSE`, `consumer-check.json`, `workspace:^`), and its own
  `__tests__/messages.test.ts` (no plan citations in shipped text) from its
  first commit.
- **Docs**: a README; a site section (`site/content/i18n/`, its
  `reference.json`, its menu in `src/sections.ts`, its preview picture with
  `bun run cards`); the skill's `references/i18n.md` by
  `bun scripts/build-skill.ts`; an `examples/i18n` project; the playground
  serving one page in two languages.

## 11. @bunnery/ui on the package

- @bunnery/ui takes `@bunnery/i18n` as a runtime dependency
  (`workspace:^`); it is browser-safe and has no dependency, so the UIs'
  bundles grow by nothing: the same code moves [I, to be measured by the
  budget rows].
- **Public names are kept**: the four options, `UiMessages`,
  `UiLocaleOptions`, each UI's key types and `checkMessages`. Their
  definitions become the package's types under these names.
- **New, needing a yes** (§17 Q14): the UIs' `messages[lang]` accepts the
  source forms of §6.1, and each UI's server function, mount and embed takes
  `i18n` (an instance, shared with the app) so a UI uses the app's sources,
  translator and cache.
- The kit's `app/kit/i18n` and `lib/kit/browser/i18n` become re-exports, so
  I18N-3 to I18N-8 and the sign-in UI change no import.

## 12. Tests

- **Moved with the core**: the parser, formatter, negotiation, formats,
  checks and pseudo-locale tests, the type tests and the differential test
  against intl-messageformat (a devDependency here instead of @bunnery/ui).
- **Sources**: object, JSON, a function; `notModified`; one load at a time;
  a slow, failing or invalid load keeps the last good copy; refresh on
  expiry and on `refresh()`; `close()` aborts.
- **Machine translation**: batching by count and characters; concurrency
  never exceeded; `perMinute` and `charactersPerDay`; retries honour
  `retryAfterMs`; the circuit; a translation with a foreign argument or a
  missing plural branch is rejected and not cached; the English hash keys.
- **The stream**: an NDJSON file larger than memory is comfortable with
  (generated, 1,000,000 entries) translated with a fake, the process's
  memory measured at its peak against the file's size, so "never held twice"
  is measured, not claimed.
- **The store**: the conformance of §6.7 against `memoryStore` and a real
  `@bunnery/cache` cache on memory and one server.
- **Server**: the middleware's `Vary` and `Content-Language`, the cookie,
  `req.t` reused (the same object for two requests); `i18nRoutes`' ETag and
  304; `translateProblems` by code, and an answer without a code untouched.
- **Nest**: @bunnery/nest's suite and the 11.2.7 and 12.2.0 matrix columns.
- **React**: the provider re-renders on an on-demand translation; StrictMode;
  the DOM harness rules of @bunnery/ui.
- **Adapters**: conformance over recorded fakes; DeepL's placeholder
  round-trip; the LLM adapter's malformed answers.
- **Every test file** passes `bun test --randomize` with printed seeds.

## 13. Pull requests, sizes and order

### 13.1 The PRs

| PR | What | Depends on | Size |
|---|---|---|---|
| **N0** | The package's skeleton: the packaging recipe, `consumer-check.json`, `treeShaking`, `messages.test.ts`, `LICENSE`, a README stub, CLAUDE.md's package list (eleven → twelve) | #1240 merged | 0.5 d |
| **N1** | The core moved (§3.2 left column, React aside), `createI18n` with static messages, `forLocale`, `negotiate`, `checkMessages`; @bunnery/ui on it through re-exports; tests and the differential test moved; budgets | N0 | 2 d |
| **N2** | Sources, the per-message and bulk translators, the stream, limits, checks, the cache and store, provenance, `subscribe`, `ready`, `refresh`; `./testing` | N1 | 3 d |
| **N3** | `./http`: `i18nMiddleware`, `i18nRoutes`, `translateProblems`; the AOT driver and `REQUEST_ENTRIES` | N1 | 1.5 d |
| **N4** | @bunnery/nest `./i18n` | N3 | 1 d |
| **N5** | `./react`: the provider and hooks moved; the kit's provider a binding | N1 (N2 for `subscribe`) | 1.5 d |
| **N6** | The CLI; @bunnery/ui's scripts call it | N1 | 1.5 d |
| **N7** | `./deepl`, `./llm`, the Google example | N2 | 1.5 d |
| **N8** | @bunnery/ui's UIs take the source forms and `i18n` (if approved, §17 Q14) | N2, N5 | 1 d |
| **N9** | Docs: README, site section, skill file, `examples/i18n`, playground | N3 to N8 | 1.5 d |
| **N10** | The Q14 bench on the moved core, once (if approved, §17 Q16) | N1 | 0.5 d |

**About 15.5 agent-days.** N0 → N1 is one lane (2.5 days); then N2, N3, N5
and N6 side by side; N4 after N3, N7 and N8 after N2; N9 last. With three
agents, about 7 to 8 working days [I]. Each agent runs its part's focused
tests on both Buns with negative controls; the coordinator runs the full
gate once on the combined work.

### 13.2 Against the other work

- **#1240 (I18N-2)** merges first: N1 and N6 move code it adds
  (`language.ts`, `scripts/i18n.ts`).
- **The sign-in UI's UA-4** builds on the kit's i18n now and needs no
  change: N1 and N5 leave `app/kit/i18n`'s exports as they are, as
  re-exports. If UA-4 lands first, N1 moves its imports' targets, not its
  imports. If the two collide in one file, UA-4 goes first [D].
- **I18N-3 to I18N-8** (4.5.0) import from the kit and are unaffected.
- **4.4.0**: all of it, as decided. If the release is tight, N4 (Nest), N7
  (adapters) and N10 can follow in a 4.4.x without breaking anything, since
  each adds an entry (§17 Q15).

## 14. Effect on the other plans

- **[bun-ui/i18n.md](../bun-ui/i18n.md)**: its core lives here from N1; its
  I18N-3 to I18N-8 are unchanged; its §6 (problems by code) uses §5.3's
  transform on the server side, where a UI's API is bunnery's.
- **[bun-ui/auth.md](../bun-ui/auth.md)**: UA-4 unchanged (§13.2); its
  better-auth error codes can become a catalogue that `translateProblems`
  uses for an app's own better-auth routes.
- **@bunnery/common**: `BunValidate`'s `"Validation failed"` and the
  default 404 text gain a `code` so they can be translated (a changed HTTP
  contract, so asked separately), and `views.ts` needs nothing.
- **@bunnery/security, @bunnery/jobs, @bunnery/auth**: each may ship a
  catalogue of its problem codes' English (an enhancement issue each, filed
  when N3 lands).
- **[bun-views](../bun-views/README.md)** (held): its templates get `t` and
  `locale` through `res.locals` with no change.
- **[create-bunnery](../create-bunnery/README.md)**: its scaffold can offer
  `@bunnery/i18n` as an option.
- **CLAUDE.md**: twelve packages; the copied `build-declarations.ts` and
  `tsconfig.build.json` become twelve, and
  `packages/common/__tests__/buildDeclarations.test.ts` lists the new copy.

## 15. Risks

- **Cost of a paid translator.** A loop that asks for every key of every
  locale on every deploy. Mitigated by D7 (keyed by the English, so only
  changed strings are asked for), the store, `charactersPerDay` and D9.
- **A bad machine translation that passes the checks.** The checks prove
  shape, not meaning. Provenance (§6.8) and `bunnery-i18n translate`'s
  review file let a human correct it; a human string always wins.
- **Moving code @bunnery/ui depends on.** Re-exports keep every import;
  @bunnery/ui's full gate and consumer check run on N1.
- **A store shared by instances on different English.** The key holds the
  English's hash, so two versions never read each other's entries.
- **Scope for 4.4.0.** 15.5 agent-days beside the sign-in UI; §13.2 names
  what can slip without a breaking change.

## 16. What this plan could not verify

- The translation services' request limits, batch sizes, tag handling and
  prices (DeepL, Google, LLM providers) [U]: read in each service's
  documentation when its adapter is built.
- That the UIs' bundles do not grow after the move [I]: the budget rows
  measure it in N1.
- The memory claim of the stream [I]: §12 measures it in N2.
- The 7 to 8 day estimate with three agents [I].
- Whether `crypto.subtle.digest` per English string is cheap enough on the
  server path [I]: it runs once per string and is cached, measured in N2.

## 17. Open questions

Each with a recommendation; the order is by how much it blocks.

1. **Q1. The package.** One package, `@bunnery/i18n`, with §3.1's entries,
   and @bunnery/ui depending on it. *Recommendation:* yes.
2. **Q2. What moves.** The whole browser core and the React provider and
   hooks (§3.2); the picker, the shell and the UI options stay in
   @bunnery/ui. *Recommendation:* yes.
3. **Q3. "JSON" in `messages[lang]`.** JSON text (a string). A URL is not
   a form of its own, since a source function fetches it in one line.
   *Recommendation:* object, JSON text, or a function; no URL form.
4. **Q4. The per-message `translate`'s fields.** As decided, `{ lang,
   message, enValue }`, with `message` the key. *Recommendation:* keep those
   names, add `note` (the English's JSDoc) and `signal`; or say if `message`
   was meant to be the English text and `enValue` something else.
5. **Q5. A missing key at render.** The fallback at once, the translation
   swapped in when ready; `ready()` to wait, for e-mails and jobs (D4).
   *Recommendation:* yes.
6. **Q6. Machine translation in the browser.** Off by default: the browser
   loads a language's JSON from `i18nRoutes` (D9). *Recommendation:* yes; an
   app that wants it passes its own `translate` that calls its API.
7. **Q7. Marking machine translations.** Record provenance and report it,
   mark nothing on the page (§6.8). *Recommendation:* yes; a visible mark can
   follow as an option if an app needs one.
8. **Q8. Limits' defaults.** §6.5's table. *Recommendation:* as listed;
   `charactersPerDay` off by default but shown in every example.
9. **Q9. Cache lifetimes.** Sources 10 minutes, served stale while
   refreshing; machine translations 30 days, keyed by the English's hash.
   *Recommendation:* as listed.
10. **Q10. Adapters.** DeepL and a generic LLM adapter as entries, Google as
    an example (§7). *Recommendation:* yes.
11. **Q11. Nest.** In @bunnery/nest's `./i18n` (D11). *Recommendation:* yes.
12. **Q12. Errors.** Translated by `code` only (D10); @bunnery/common's
    "Validation failed" and 404 text get a code in a separate, asked
    change. *Recommendation:* yes.
13. **Q13. The request.** `req.locale`, `req.t` and `req.text` set by the
    middleware, as @bunnery/auth sets `req.session`; `res.locals` for
    views. *Recommendation:* yes.
14. **Q14. The UIs' options.** Each UI's `messages[lang]` takes the source
    forms, and each UI's server function, mount and embed takes `i18n`, an
    app's instance (N8). *Recommendation:* yes, in 4.4.0; the four existing
    options stay.
15. **Q15. 4.4.0's scope.** All of §13 as decided; if it is tight, N4, N7
    and N10 follow in 4.4.x. *Recommendation:* yes.
16. **Q16. The speed run.** The Q14 bench once on the moved core (N10), to
    confirm no regression. A speed run, so it needs a yes.
    *Recommendation:* run it once, under a minute, when N1 is gated.
17. **Q17. The pseudo-locales.** Public in `./pseudo` and the CLI.
    *Recommendation:* yes.
18. **Q18. React floor.** `react >=19`, an optional peer of `./react` only.
    *Recommendation:* yes.

## 18. Names needing approval

| Name | Where | What |
|---|---|---|
| `@bunnery/i18n` | the package | §3 |
| `createI18n`, `I18n`, `I18nOptions` | `.` | §4.1 |
| `catalogues`, `locales`, `fallbackLocale`, `messages`, `translate`, `cache`, `limits` | `I18nOptions` | §4.1, §6 (`locales`, `fallbackLocale`, `messages` as the UIs have them) |
| `defineMessages`, `MessageCatalogue` | `.` | §4.1 (internal to @bunnery/ui today) |
| `i18n.negotiate`, `i18n.forLocale`, `i18n.ready`, `i18n.refresh`, `i18n.subscribe`, `i18n.provenance`, `i18n.close` | `I18n` | §4.2, §4.3, §5.5, §6.4, §6.7, §6.8 |
| `LocaleText` (`t`, `rich`, `format`, `locale`, `dir`) | `.` | §4.3 |
| `checkMessages` | `.` | §4.4 (the UIs' per-UI functions keep the name) |
| `localeDirection`, `canonicalLocale`, `parseAcceptLanguage` | `.` | §4.2 (internal today) |
| `MessagesSource`, `SourceHelpers` (`english`, `translate`, `signal`, `etag`), `notModified` | `.` | §6.1 |
| `MachineTranslator`, `TranslateRequest` (`lang`, `message`, `enValue`, `note`, `signal`), `translateMany`, `retryAfterMs` | `.` | §6.2, §6.5 |
| `EnglishEntry` (`key`, `message`, `note`), `EnglishStream` | `.` | §6.3 |
| `limits`: `concurrency`, `batchSize`, `batchCharacters`, `perMinute`, `charactersPerDay`, `retries`, `timeoutMs`, `cooldownMs`, `collectMs` | `I18nOptions` | §6.4, §6.5 |
| `cache`: `ttl`, `machineTtl`, `refreshInterval`, `timeoutMs`, `store`; `I18nStore` | `I18nOptions` | §6.7 |
| `i18nMiddleware`, `I18nRequest`, `req.locale`, `req.t`, `req.text`, `res.locals.locale`, `res.locals.t` | `./http` | §5.1 |
| `i18nRoutes`, `translateProblems` | `./http` | §5.2, §5.3 |
| `I18nModule`, `@Locale()`, `@Text()` | @bunnery/nest `./i18n` | §5.4 |
| `I18nProvider`, `useText`, `useFormat`, `useLocale` | `./react` | §8 |
| `pseudoMessages`, `PSEUDO_LOCALES`, `en-XA`, `ar-XB` | `./pseudo` | §9 |
| `deeplTranslator`, `llmTranslator` | `./deepl`, `./llm` | §7 |
| `fakeTranslator`, `memoryStore`, `runTranslatorConformance` | `./testing` | §7, §12 |
| `bunnery-i18n` with `extract`, `check`, `types`, `pseudo`, `translate` | the bin | §9 |
| `i18n` | each UI's server function, mount and embed | §11 (Q14) |
