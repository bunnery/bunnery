# `@bunnery/ui` in your readers' languages

Runnable examples for the language options every
[`@bunnery/ui`](../../../packages/ui/README.md#language-and-direction) UI
takes, shown on the jobs UI: a host translating one string, adding a
language the UI has no translation for, changing an English sentence, and
wording an API's errors, on a served UI, on a mount and in a host's own
React app.

Each file is a script that checks what it shows with
[`../jobs/shared/check.ts`](../jobs/shared/check.ts), so a wrong answer fails
it. The ones that drive Chrome skip visibly without it (`BUN_CHROME_PATH`
names one; `EXAMPLE_BROWSER=0` skips them).

```bash
cd examples/ui/i18n
bun 01-served/languages.ts          # negotiation, the host's words, a fixed language, the refusals, over HTTP
bun 01-served/problems.ts           # an API's errors worded by their code, in Chrome
bun 02-mount/mount-languages.ts     # mountJobsUi in the host's languages, setLocale(), in Chrome
bun 03-embed/embed-languages.ts     # <JobsConsole> in the host's React app, its locale prop, in Chrome
bun 04-host-menu/section-labels.ts  # a host's own menu named in French from its messages, no browser
bun 04-host-menu/mount-menu.ts      # a host's own menu beside mountJobsUi, from onSectionLabels, in Chrome
bun run-all.ts                      # every example; prints ok / FAIL
```

No install step: the packages resolve from the repo's root `node_modules`,
and the memory driver keeps everything in the process.

| Example | What it shows |
|---|---|
| [`01-served/languages.ts`](./01-served/languages.ts) | `jobsUi({ locales, messages })` over a real socket: `Accept-Language` picks French for `fr-CA`, the host's own German for `de-AT` (a language the UI has no translation for) and English for anything else, each page with `<html lang dir>` and `Vary: Accept-Language`; the words a reader who switches fetches from `<basePath>/i18n/<locale>.json` (the host's German and its changed English sentence, `404` for a language not offered); `locale: "fr"` answering French whatever is asked, with no `Vary`; `checkMessages()` clean on these words and naming a mistyped key; and `ConfigError` for a mistyped key, a message that is not ICU, an argument the English lacks, a tag that is not a language and a `locale` outside `locales` |
| [`01-served/problems.ts`](./01-served/problems.ts) | An API's errors in Chrome, in English, in English with the host's words, and in French: a missing queue's heading in the host's French, with the API's detail kept in English and marked `lang="en"` and `data-untranslated` in both languages; a proxy's bare `503` shown as the client's English (marked) until the host's `jobs.problems.HTTP` replaces it, in English and in French (not marked) |
| [`02-mount/mount-languages.ts`](./02-mount/mount-languages.ts) | `mountJobsUi` in a host page in Chrome with the host's German and one French string: `lang` and `dir` on the mount's element while the host's `<html>` keeps its own, `setLocale()` to French, to `ar-XB` (right to left, the host's page untouched) and back to English, and a `TypeError` for a tag that is not a language |
| [`03-embed/embed-languages.ts`](./03-embed/embed-languages.ts) | `<JobsConsole>` in a React app of the host's own ([`browser/App.tsx`](./03-embed/browser/App.tsx)), bundled with `Bun.build` and its React: the host's menu passes `locale`, which switches the UI from German to French, to `ar-XB` (right to left inside the host's left-to-right page) and back to English, with no stylesheet of the UI's in the host's bundle; the host's own side menu names the sections as the UI shows them, from `onSectionLabels` |
| [`04-host-menu/section-labels.ts`](./04-host-menu/section-labels.ts) | `jobsSectionLabels`, `securitySectionLabels` and `docsSectionLabels` naming each UI's sections from the host's French, `''` read as one apostrophe, a section without a message in English; with `jobsSectionsFor`, a menu of exactly the sections the UI's nav shows; a message naming `{count}` skipped with one warning |
| [`04-host-menu/mount-menu.ts`](./04-host-menu/mount-menu.ts) | `mountJobsUi` beside a menu of the host's own, drawn from `onSectionLabels`: German, then French after `setLocale()`, `onLocaleChange` telling the language each time, `sectionLabels()` answering the same names, told once per language |
