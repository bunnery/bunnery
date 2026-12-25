# `@bunnery/ui/auth` examples

Runnable examples for the sign-in pages of
[`@bunnery/ui`](../../../packages/ui/guides/auth.md): `authUi()` over an
app's own better-auth instance.

Each file is a script that checks what it shows with
[`../jobs/shared/check.ts`](../jobs/shared/check.ts), so a wrong answer fails
it.

```bash
cd examples/ui/auth
bun 01-pages/pages.ts    # which pages show, checked against the guide's table
bun 02-fields/fields.ts  # your own sign-up fields: the form and the server agree
bun 03-embed/bundle.ts   # the pages in a host's own React bundle
bun run-all.ts           # every example; prints ok / FAIL
```

No install step: the packages resolve from the repo's root `node_modules`,
and better-auth's memory adapter keeps everything in the process.

| Example | What it shows |
|---|---|
| [`01-pages/pages.ts`](./01-pages/pages.ts) | The guide's table "Which pages show", parsed and checked: every row names a page the UI routes and every routed page has a row; each described condition is true on an instance with the plugin or option the row names and false without it, as `describeAuth()` reads it; the page's code reads that condition and the `pages` option that hides it, and a page shown "always" never answers "Page not found"; with negative controls for each kind of drift |
| [`02-fields/fields.ts`](./02-fields/fields.ts) | `authFields()` declaring a text, a select and a number field, served by `authUi()` in its `config.json` with the server's rules (`enforced`), relabelled by `authUi({ fields })`; `checkField()` (the form's check) and better-auth's `/sign-up/email` refusing the same wrong values, the server naming each field, and accepting the same right ones |
| [`03-embed/bundle.ts`](./03-embed/bundle.ts) | `@bunnery/ui/auth/embed` bundled by a host with `Bun.build`: `<AuthUiProvider>` with `<SignInForm>` holding none of the other pages' code and no CAPTCHA widget; with the `captcha` prop, the widgets only in lazy chunks; and `<AuthUi>`, the control, holding every page |
