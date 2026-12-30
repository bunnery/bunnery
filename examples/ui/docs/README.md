# `@bunnery/ui/docs` examples

Runnable examples for the docs viewer of
[`@bunnery/ui`](../../../packages/ui/README.md#the-docs-viewer-docs), mounted
in a page of your own, and its screens embedded in a host's own React app
(`/docs/embed`). The served viewer (`docsUi()`) and
`docsRouter`'s self-hosted viewer are in
[`examples/common/13-api-docs`](../../common/13-api-docs); the options every
UI shares, on `docsUi()` too, in
[`../jobs/10-options/shared-options.ts`](../jobs/10-options/shared-options.ts).

Each file checks what it shows with
[`../jobs/shared/check.ts`](../jobs/shared/check.ts); those in `01-mount`
and `05-served` drive headless Chrome through `Bun.WebView`, and skip visibly without Chrome.

```bash
cd examples/ui/docs
bun 01-mount/fetch-and-encryption.ts   # mountDocsUi() with fetch and encryptor
bun 02-language/language.ts            # the viewer's language options
bun 03-embed/bundle.ts                 # the screens in a host's own React bundle
bun 04-theme/theme.ts                  # colours, font and radius
bun 05-served/encryption.ts            # docsUi({ encryption }): which reads are sealed
bun 05-served/management-api.ts        # docsUi() over createJobsApi({ encrypted: true })'s own document
bun run-all.ts                         # every example; prints ok / FAIL
```

| Example | What it shows |
|---|---|
| [`01-mount/fetch-and-encryption.ts`](./01-mount/fetch-and-encryption.ts) | `mountDocsUi()` from the hashed module `docsUiMountTags()` names, mounted at the page's own path: the document read through your `fetch`; with `encryptor` (`createEncryptor()` of `@bunnery/encryption`), a document behind `encryptedRoute()` read as a sealed message (its bodiless GET carrying `x-bunnery-encryption`) and drawn, your `fetch` handed the sealed request; a plain answer to an encrypted read refused (`PlaintextReplyError`), so the viewer shows its error and never the document; and a viewer mounted without `encryptor` against `encryptedRoute()`, answered `415`; and with `encryptor`, a try-it on an operation the document marks `x-bunnery-encryption` (`generateOpenApi()` marks the routes behind `encryptedRoute()`) sent sealed and answered 200, while one it does not mark goes plain and is answered 200 |
| [`02-language/language.ts`](./02-language/language.ts) | `docsUi()`'s `locale: "auto"` answering `fr-CA` in French with `Vary: Accept-Language`, a language not offered in English, your `docs.` messages in the page and at `<basePath>/i18n/fr.json` (a language not offered: `404`), a fixed right-to-left `locale: "ar"` (`dir="rtl"`, no `Vary`), `checkMessages()` from `@bunnery/ui/docs/browser` in an app's own test, the same options on `docsRouter`'s `"self-hosted"` viewer, and the refusals (a bad tag, an unknown key, an argument the English lacks, a `locale` not among `locales`) |
| [`03-embed/bundle.ts`](./03-embed/bundle.ts) | `@bunnery/ui/docs/embed` bundled by a host with `Bun.build`: `<HttpReference>` in the host's `<QueryClientProvider>` and `<RouterProvider>`, its stylesheets carried by the entry, no server code; and the control, `/docs/embed/client` alone, with no screen and no stylesheet |
| [`04-theme/theme.ts`](./04-theme/theme.ts) | A `theme` with colours, a `font` and a `radius` on `docsUi()`: served as `<basePath>/assets/theme-<hash>.css` (cached as immutable), with `--font-sans`, `--radius` and half of it as `--radius-sm`, and each scheme's accent; the same theme on `docsRouter`'s `"self-hosted"` viewer giving the same stylesheet; a colour too faint to read warned on the docs router's logger, the page still served; and the refusals (a font that is not a `font-family` list, a radius past 32 or not whole) |
| [`05-served/encryption.ts`](./05-served/encryption.ts) | `docsUi({ encryption: { publicKeys } })` over a ledger API whose `/sealed` routes sit behind `encryptedRoute()` and whose `/plain` routes do not, its document from `generateOpenApi()` marking the sealed operations `x-bunnery-encryption`: the document read from a URL is sealed, a marked try-it is sealed and answered 200, an unmarked one is sent plain and answered 200; a thunk's own `document.json` stays plain while its marked try-it is sealed; and the negative control, the same viewer over a document without the marks, whose try-it of a sealed route goes plain and is refused 415 |
| [`05-served/management-api.ts`](./05-served/management-api.ts) | `docsUi({ document: "<api>/openapi.json", encryption })` beside `createJobsApi({ encrypted: true })`, the API behind an app-level `encryptedRoute()` its own document cannot see: the document read sealed, the try-it of `listQueues` sealed, answered 200 and opened in the page; and the negative control, the same API without `encrypted`, whose document marks nothing, so its try-it goes plain and is refused 415 |
