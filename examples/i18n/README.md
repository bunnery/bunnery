# `@bunnery/i18n` examples

Runnable examples for [`@bunnery/i18n`](../../packages/i18n): messages
written once in English, their translations held to it, a server that
answers in each request's language, translations loaded from a source,
machine translation behind its checks, React, and the `bunnery-i18n`
command.

Each file is a script. Its opening comment says what it shows and how to run
it; its output narrates what happened, and the `✓` lines are assertions (a
failed one exits non-zero, so `run-all.ts` reports it).

```bash
cd examples/i18n
bun 01-messages/basics.ts          # start here
bun run-all.ts                     # every example; prints ok / skip / FAIL
bun run-all.ts 02 04               # only folders 02-* and 04-*
```

No install step, no account and no setting: the examples use the workspace
packages through the repo's root `node_modules`, and the services they call
(a translation service, DeepL) are stand-ins on a local port. Nothing is
sent out.

### 01 — Messages

| File | Shows |
|---|---|
| [`basics.ts`](./01-messages/basics.ts) | `defineMessages()` and `createI18n()`; one language's text with `forLocale()`; a plural and an exact match; the fallback from `pt-PT` to `pt` and from a missing French message to English, with the number still in French; `negotiate()` with a header and a stored choice; `rich()` with a tag, and with a typed renderer giving `string[]`; the language's number format; an Arabic name isolated in right-to-left text |
| [`checks.ts`](./01-messages/checks.ts) | `checkMessages()` on a whole Polish translation and on one with four problems (a missing plural form, a translated argument, a foreign tag, a key no catalogue has); `createI18n()` refusing the same as it starts; a left-out argument, which it allows |
| [`formatting.ts`](./01-messages/formatting.ts) | `text.format` in two languages: numbers, sizes in binary units with `—` for a missing one, percentages, durations, relative times, dates, lists and units; messages given as JSON text; `dir` and a value isolated in Arabic; `canonicalLocale()`, `parseAcceptLanguage()` by weight and `localeDirection()`; quoted braces, a quoted tag and `''` in a message, and `rich()` needing no renderer for a quoted tag |
| [`pseudo.ts`](./01-messages/pseudo.ts) | `pseudoMessages()` and `PSEUDO_LOCALES` from `@bunnery/i18n/pseudo`: `en-XA` bracketed, accented and longer, `ar-XB` the English right to left, both passing `checkMessages()` with a plural and a tag kept, and the refusals of another locale and an English message that does not parse |

### 02 — A server

| File | Shows |
|---|---|
| [`middleware.ts`](./02-server/middleware.ts) | `i18nMiddleware` on @bunnery/common choosing from `Accept-Language` and a cookie, with `Content-Language` and `Vary`; `translateProblems` translating an error answer by its `code` and keeping it; `i18nRoutes` serving a page its translations with an `ETag` and a `304` |
| [`more-server.ts`](./02-server/more-server.ts) | The language chosen on a plain `Bun.serve` with `negotiate()` and a stored choice, the headers set by hand; a view reading `res.locals.t`; `i18nRoutes`' `authorize` refusing with a `403` problem coded `FORBIDDEN`, a `HEAD` with the same `ETag`, and a locale not offered going on to the next handler; the adapter's error handler's answer translated by its code, without `Content-Language`; `translateProblems` refusing a catalogue the instance does not hold |
| [`problem-values.ts`](./02-server/problem-values.ts) | `translateProblems` with the values a detail names: a real `createJobsApi()` 404 translated from its `context.queue`, a problem's `params` values as arguments, a top-level member winning a clash, a nested `context` value not an argument |

### 03 — Sources

| File | Shows |
|---|---|
| [`loading.ts`](./03-sources/loading.ts) | A source that fetches a language from a translation service: the English until it loads, `ready()` and `subscribe()`, a reload that sends the `ETag` back and keeps the copy on a `304`, a failed load that keeps the last copy with one warning, and a synchronous source reading a `bun:sqlite` table |
| [`freshness.ts`](./03-sources/freshness.ts) | `cache.ttl`: a stale copy shown while one reload runs; `{ notModified: true }` keeping the copy; a load past `cache.timeoutMs` keeping the last good copy with one warning; a message that does not parse left out with one warning and the rest used; the messages in code winning over the source; `cache.refreshInterval` reloading on a timer until `close()`; the cache options' refusals |

### 04 — Machine translation

| File | Shows |
|---|---|
| [`translator.ts`](./04-machine/translator.ts) | A translator for what a language lacks: a person's translation never sent, `provenance()`, a translation that fails the checks dropped with one warning, and a second instance served from the store without asking again |
| [`deepl.ts`](./04-machine/deepl.ts) | `deeplTranslator()` against a stand-in for DeepL's API: a plural sent as XML with each Polish form, one request for the language, and a tag kept around the translated words |
| [`deepl-options.ts`](./04-machine/deepl-options.ts) | `deeplTranslator()`'s `formality` and `glossaryId`, the key in DeepL's header, the language codes DeepL tells apart (`fr-CA` as French, `PT-BR`/`PT-PT`, `ZH-HANT`/`ZH-HANS`; English never sent), the endpoint a `:fx` key and a paid key choose, a `429` tried again after its `Retry-After`, a `403` falling back with a warning that names the status and never the key, and the option refusals |
| [`limits.ts`](./04-machine/limits.ts) | An adapter object with `translateMany` (one batch, `provenance()` naming it), a hand-written function retried after an error carrying `retryAfterMs`, the circuit opening once `limits.retries` are spent (one warning, no call during `cooldownMs`), `limits.charactersPerDay` (one warning), a whole language from an NDJSON stream with its notes, `cache.store` on a @bunnery/cache cache read by a second instance that calls no translator, and the limits' refusals |
| [`llm.ts`](./04-machine/llm.ts) | `llmTranslator()` from `@bunnery/i18n/llm` over a stand-in model: one prompt per language naming it and asking for a JSON array, the array read out of a code fence, an answer without one failing the batch, the wrong number of strings refused, the option refusals, and `runTranslatorConformance()` from `@bunnery/i18n/testing` run with `bun test` as an app's own test would |

### 05 — The command line

| File | Shows |
|---|---|
| [`commands.ts`](./05-command-line/commands.ts) | `bunnery-i18n extract`, `check`, `pseudo` and `translate` on an app made in a temporary folder: the English and its notes from the JSDoc, a missing message named with exit status 1, a pseudo-locale, and a missing message machine-translated and counted as such |

### 06 — React

| File | Shows |
|---|---|
| [`provider.ts`](./06-react/provider.ts) | `I18nProvider`, `useText` and `useFormat` rendered to HTML: French text, number and a link from a tag, and English outside a provider |
| [`in-the-browser.ts`](./06-react/in-the-browser.ts) | A React page bundled with `Bun.build` and driven in headless Chrome (skips without one): French loaded from the server's `i18nRoutes` by a source function and re-rendered when it arrives, `useLocale()`'s picker keeping the choice in `localStorage` under `storageKey` and winning over the `locale` prop after a reload, `root` taking `lang` and `dir` (right to left for Arabic, with English for what it lacks), and `setLocale("auto")` forgetting the choice |
