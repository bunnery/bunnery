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
| [`basics.ts`](./01-messages/basics.ts) | `defineMessages()` and `createI18n()`; one language's text with `forLocale()`; a plural and an exact match; the fallback from `pt-PT` to `pt` and from a missing French message to English, with the number still in French; `negotiate()` with a header and a stored choice; `rich()` with a tag; the language's number format; an Arabic name isolated in right-to-left text |
| [`checks.ts`](./01-messages/checks.ts) | `checkMessages()` on a whole Polish translation and on one with four problems (a missing plural form, a translated argument, a foreign tag, a key no catalogue has); `createI18n()` refusing the same as it starts; a left-out argument, which it allows |

### 02 — A server

| File | Shows |
|---|---|
| [`middleware.ts`](./02-server/middleware.ts) | `i18nMiddleware` on @bunnery/common choosing from `Accept-Language` and a cookie, with `Content-Language` and `Vary`; `translateProblems` translating an error answer by its `code` and keeping it; `i18nRoutes` serving a page its translations with an `ETag` and a `304` |

### 03 — Sources

| File | Shows |
|---|---|
| [`loading.ts`](./03-sources/loading.ts) | A source that fetches a language from a translation service: the English until it loads, `ready()` and `subscribe()`, a reload that sends the `ETag` back and keeps the copy on a `304`, and a failed load that keeps the last copy with one warning |

### 04 — Machine translation

| File | Shows |
|---|---|
| [`translator.ts`](./04-machine/translator.ts) | A translator for what a language lacks: a person's translation never sent, `provenance()`, a translation that fails the checks dropped with one warning, and a second instance served from the store without asking again |
| [`deepl.ts`](./04-machine/deepl.ts) | `deeplTranslator()` against a stand-in for DeepL's API: a plural sent as XML with each Polish form, one request for the language, and a tag kept around the translated words |

### 05 — The command line

| File | Shows |
|---|---|
| [`commands.ts`](./05-command-line/commands.ts) | `bunnery-i18n extract`, `check`, `pseudo` and `translate` on an app made in a temporary folder: the English and its notes from the JSDoc, a missing message named with exit status 1, a pseudo-locale, and a missing message machine-translated and counted as such |

### 06 — React

| File | Shows |
|---|---|
| [`provider.ts`](./06-react/provider.ts) | `I18nProvider`, `useText` and `useFormat` rendered to HTML: French text, number and a link from a tag, and English outside a provider |
