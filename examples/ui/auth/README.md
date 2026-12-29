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
bun 04-guides/brand.ts   # a site guide's own files, checked in Chrome (and the others in 04-guides/)
bun 05-options/options.ts  # authUi()'s options, safeReturnTo(), authUiLinks()
bun 06-browser/defended-sign-in.ts  # the page behind a CAPTCHA rule and a rate limit (Chrome)
bun 06-browser/mount.ts  # mountAuthUi() in a host page (Chrome)
bun 06-browser/encrypted-sign-in.ts  # the pages served with encryption (Chrome)
bun 06-browser/confirm.ts  # "Confirm it's you" for a session too old to list the devices (Chrome)
bun run-all.ts           # every example; prints ok / skip / FAIL
```

No install step: the packages resolve from the repo's root `node_modules`,
and better-auth's memory adapter keeps everything in the process. The
`04-guides/` examples drive headless Chrome through `Bun.WebView`, and skip,
saying so, without one (`BUN_CHROME_PATH` points at a Chrome; `EXAMPLE_BROWSER=0`
skips them). Each runs a documentation site guide's own files from
`examples/docs/`, unchanged but for the port, and checks what the guide says a
browser shows.

| Example | What it shows |
|---|---|
| [`01-pages/pages.ts`](./01-pages/pages.ts) | The guide's table "Which pages show", parsed and checked: every row names a page the UI routes and every routed page has a row; each described condition is true on an instance with the plugin or option the row names and false without it, as `describeAuth()` reads it; the page's code reads that condition and the `pages` option that hides it, and a page shown "always" never answers "Page not found"; with negative controls for each kind of drift |
| [`02-fields/fields.ts`](./02-fields/fields.ts) | `authFields()` declaring a text, a select and a number field, served by `authUi()` in its `config.json` with the server's rules (`enforced`), relabelled by `authUi({ fields })`; `checkField()` (the form's check) and better-auth's `/sign-up/email` refusing the same wrong values, the server naming each field, and accepting the same right ones |
| [`03-embed/bundle.ts`](./03-embed/bundle.ts) | `@bunnery/ui/auth/embed` bundled by a host with `Bun.build`: `<AuthUiProvider>` with `<SignInForm>` holding none of the other pages' code and no CAPTCHA widget; with the `captcha` prop, the widgets only in lazy chunks; and `<AuthUi>`, the control, holding every page |
| [`04-guides/sign-up-fields.ts`](./04-guides/sign-up-fields.ts) | The guide "Add your own sign-up fields": the sign-up page lists Company, Plan and Team size after its own fields; "Create account" with `0` in Team size shows "Use 1 or more." under it and makes no account |
| [`04-guides/emails.ts`](./04-guides/emails.ts) | The guide "Send the e-mails and texts sign-in needs": the confirmation, reset and invitation links its stand-in mail service writes, each opened in Chrome on its page; a used link's reason and "Send a new link"; `onAPIError.errorURL` landing on the pages' `/error` |
| [`04-guides/brand.ts`](./04-guides/brand.ts) | The guide "Brand the sign-in pages": the logo linking home, "Welcome back" as heading and tab title, the address field's example, the button in the light and (system dark mode) dark teal, and no colour warning at start-up |
| [`04-guides/react-page.ts`](./04-guides/react-page.ts) | The guide "Sign-in inside your React app": its `app.tsx` bundled as the guide does, the form between the host's header and heading, styled by `/auth/mount.css` without restyling the host, signing in greeting "Hello, Ada Lovelace" and signing out; at 390, 768 and 1440 px, with and without reduced motion, no sideways scroll |
| [`04-guides/nest.ts`](./04-guides/nest.ts) | The guide "Add sign-in pages to a NestJS app on Bun": its `main.ts` with the guide's `tsconfig.json`, the printed `ui.links.signIn("/me")` opening the sign-in page past the app's guard, and "Create one" then signing up landing on `/me` with the name |
| [`05-options/options.ts`](./05-options/options.ts) | `authUi()`'s options, each checked in what the pages are served: `basePath` at or under better-auth's refused (`ConfigError`) and better-auth under the pages working; `afterSignIn`, `afterSignOut`, `returnParam`, `returnOrigins`, `pages: { signUp: false }` and `twoFactor: { trustDevice: true }` in `config.json` (`Cache-Control: no-store`), `isAuthUiDescription()` passing it and refusing another version, `ui.description`, the router not answering a `POST`; `safeReturnTo()` keeping a path and an allowed origin and refusing another origin, `//host`, a sign-in page, `javascript:` and none; `authBase` on another origin joining `connect-src`; better-auth's `captcha()` plugin with Turnstile: the widget and endpoints in the config, the secret key nowhere, Turnstile's host in `script-src`/`frame-src` only then, a start-up warning without a site key; `locale: "ar"` right to left and an unknown `auth.` key refused; `ui.unauthorized` handed to `jobsUi()`; `authUiLinks({ origin })`'s absolute `error`, `signIn(returnTo)` and `invitation(id)` |
| [`06-browser/defended-sign-in.ts`](./06-browser/defended-sign-in.ts) | the sign-in page behind @bunnery/security in headless Chrome, better-auth's routes marked as logins by `authSignInProfiles()`: after two wrong passwords a CAPTCHA rule (`require: { afterFailures: 2 }`, the proof-of-work provider) refuses the next sign-in with a `403`, the page solves the challenge by itself and sends it again with `x-captcha-response` and `x-captcha-provider: pow`, and lands on `afterSignIn`; a rate limit's `429` turns the button into "Wait N seconds", disabled, counting down. Skips without Chrome |
| [`06-browser/mount.ts`](./06-browser/mount.ts) | `mountAuthUi()` in a host page in headless Chrome: the sign-in form drawn inside the host's element under the host's own header, `basePath` and `configUrl`, the "Create one" link handed to `onNavigate` (`/account/sign-up?returnTo=…`, keeping the page's `returnTo`) rather than loaded, a sign-in with `returnTo` reported to `onSignedIn` (`/orders/42`) without a page load, and a `TypeError` with neither or both of `config` and `configUrl`. The prebuilt mount is built into a temporary folder when the package has none. Skips without Chrome |
| [`06-browser/encrypted-sign-in.ts`](./06-browser/encrypted-sign-in.ts) | `authUi({ encryption: { publicKeys } })` over a better-auth behind `encryptedRoute()` in headless Chrome: signing up, opening the confirmation e-mail's link and signing in, with every call the pages made to better-auth encrypted and answered `200`, and the password in none of them as they arrived; the link's route left out of the `encryptedRoute()`, since a link cannot be encrypted. Negative controls: the same pages without `encryption` send the password readable and are refused `415`, and an `encryptedRoute()` over the whole base path refuses the e-mail's link with `415`. Skips without Chrome |
| [`06-browser/confirm.ts`](./06-browser/confirm.ts) | "Confirm it's you" in headless Chrome, with better-auth's `session.freshAge` at 6 seconds: once the session is older, the sessions page says a recent sign-in is needed and links to `/auth/confirm?returnTo=%2Fauth%2Faccount%2Fsessions`; a wrong password stays on the page saying so, the right one (over `stepUpHandler()`, given as `authUi({ stepUp: { endpoint } })`) goes back to the sessions page, which now lists "This device". The control: the same app without `stepUp` links to "Sign in again" at the sign-in page with the same `returnTo`, and offers no confirm link. Skips without Chrome |
