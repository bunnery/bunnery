# Evidence for the localisation plan ([`../../i18n.md`](../../i18n.md))

Run on 2026-12-24 from `develop` at `90de9434`, on Bun 1.5.0+9749a871a,
Linux x64, 16 cores. The machine was shared and busy (load average 49 to 61
during the runs). **Bytes and behaviour only**: no runtime speed was
measured or compared (the standing rule). Section 4 of `measure.out.txt`
prints the wall time of one type-check per variant, as an indication of
editor and CI cost, not a benchmark.

| File | What it shows | Re-run |
|---|---|---|
| [`inventory.ts`](inventory.ts), [`inventory.out.txt`](inventory.out.txt) | the text in `packages/ui/app/**`, per UI and the kit, read with TypeScript's parser: **4,408 user-visible strings, 3,341 distinct, about 17,000 words**; 537 sentences built from template literals and 160 split around a value in JSX; the formats (`Intl` use, 44 calls of the jobs UI's English `plural()`, 40 `=== 1 ?` ternaries, 12 `word(s)`, 28 numbers fixed to English with `toLocaleString("en")`, 21 exported `format*()` helpers); the server text the apps show (`.detail` read 74 times; 53 @bunnery/jobs codes, 25 @bunnery/security codes with 146 `new ApiProblem(` sites, 49 better-auth base codes); the CSS (**67 physical declarations against 17 logical** in 27 stylesheets, per file); arrow and chevron glyphs; the shell's fixed `<html lang="en">` | `bun docs/plans/bun-ui/evidence/i18n/inventory.ts` (`--dump` writes every string with its place to `inventory.strings.json`, not kept) |
| [`ui-sizes.ts`](ui-sizes.ts), [`ui-sizes.out.txt`](ui-sizes.out.txt) | each UI's entry module today against its budget in `__tests__/budget.test.ts`: **jobs 109.7 KiB gzipped of 112 (2.3 KiB left), security 113.8 of 119 (5.2), docs 107.0 of 114 (7.0)** | `bun docs/plans/bun-ui/evidence/i18n/ui-sizes.ts` |
| [`probes/`](probes/) ([`measure.ts`](probes/measure.ts), [`measure.out.txt`](probes/measure.out.txt)) | (1) the bundle bytes of each candidate formatting the same messages, minified for the browser with React external; (2) English in the entry and each other locale in its own chunk (`own/lazy.ts`); (3) typing: the own layer's `types.check.ts` (a wrong key, a missing, misspelled or wrong-typed argument, a missing nested argument, an incomplete translation, an unknown override: each an error), with a negative control; i18next's typed keys and arguments; react-intl's typed ids with unchecked values; Lingui without its macro unchecked; (4) the type-check cost of a catalogue the UIs' size; (5) the own layer's output in English, French and Arabic (plural categories, ordinals, dates, `dir`), host overrides, and two negative controls; (6) the own layer against intl-messageformat on the same strings: **57 of 57 identical** | copy the folder outside the repository, then `bun install && bun measure.ts` (it installs the exact versions in `probes/package.json`; `trustedDependencies: []`, so no install script runs) |
| [`probes/own/`](probes/own/) | the own-layer sketch (`i18n.ts`: an ICU subset parser, a formatter over `Intl`, the type-level argument parser, `directionOf`), its catalogues (`en.ts`, and `fr.ts` and `ar.ts`, fixtures not reviewed by a translator), `react.tsx` (a provider and a hook), `lazy.ts` | imported by `measure.ts` |
| [`probes/libs/`](probes/libs/) | the same messages in intl-messageformat, react-intl, i18next, react-i18next, @lingui/core (catalogue compiled ahead of time by `measure.ts` with `@lingui/message-utils`, as `lingui compile` would), @lingui/react, messageformat 4 (MessageFormat 2) and typesafe-i18n | built by `measure.ts` |
| [`probes/types-*/`](probes/) | the libraries' typing probes, one project each (i18next's `CustomTypeOptions` augmentation would otherwise leak into the others) | checked by `measure.ts` |

## Read, not run

- The registry (`npm view <package> --json`, 2026-12-24): each library's
  version, publish date, licence, types, `sideEffects`, dependencies and
  peers (plan §3.1).
- The libraries' documentation, fetched 2026-12-24 (plan §3.1): i18next's
  TypeScript page (`strictInterpolationChecks`, TypeScript 5), its plurals
  page (`_one`/`_other` suffixes over `Intl.PluralRules`; ICU through a
  plugin); react-intl's page (typed ids through `FormatjsIntl.Message`; the
  `Intl` APIs it needs); Lingui's introduction (a Babel or SWC macro, extract
  and compile steps; "around 2 kB"); Paraglide's site (a compiler; "default
  output retains configured locales for every used message"; `setLocale()`
  reloads the document by default); typesafe-i18n's README (a generator over
  the base locale; no maintenance notice; last release 2026-02-11);
  the `proposal-intl-messageformat` repository (Stage 1, a polyfill in the
  messageformat project); the `:dir()` reference page (Baseline, widely available since
  December 2023).
- `packages/ui/lib/kit/shell.ts:136-152` (`<html lang="en">`, the entry's
  `integrity`), `lib/kit/assets.ts:343-351` (Bun's chunk-preload runtime for
  `import()`), `lib/kit/shell.ts:74-80` (`connect-src 'self'` first, in
  every UI), `lib/kit/browser/idleText.ts` (the replaceable-text check),
  `lib/kit/browser/mount.ts:172-256` (`MountOptions`, `MountedUi.setTheme`),
  `app/jobs/format.ts` and `app/jobs/components/formatRelative.ts`.
- `packages/jobs/lib/api/errors.ts` (a 5xx `detail` is the title; a 4xx
  `detail` is often the library error's message; `context` is whitelisted),
  `packages/jobs/lib/api/contract/constants.ts:1139` (`API_ERROR_STATUS`),
  `packages/security/lib/control/problems.ts` (`ApiProblem`, `detail` from
  the call site) and `contract/constants.ts:114` (`SECURITY_API_ERROR_CODES`).
