# @bunnery/i18n

> **Being built.** This package is new in 4.4.0, and its parts land one by
> one. This README describes what has landed.

Messages in many languages, for a Bun server and a browser alike. No
dependency, and nothing runs when it is imported.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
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
| `@bunnery/i18n` | a browser, Bun | `canonicalLocale`, `parseAcceptLanguage`, `localeDirection` |

## Browser safety and tree-shaking

The root entry reaches no `node:*` or `bun` module and no other package.
`package.json` declares `"sideEffects": false`, and a test holds it true: an
app that only negotiates a language bundles to under 1 KB.
