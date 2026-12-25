# `@bunnery/ui/security` examples

Runnable examples for the security UI of
[`@bunnery/ui`](../../../packages/ui/guides/security.md): the
management UI and analytics page for
[`@bunnery/security`](../../../packages/security)'s control plane.

Each file is a script that checks what it shows with
[`../jobs/shared/check.ts`](../jobs/shared/check.ts), so a wrong answer fails
it.

```bash
cd examples/ui/security
bun 01-screens/permissions.ts   # what each element needs, checked
bun 02-mount/beside-the-api.ts  # securityUi() beside createSecurityApi(), over HTTP
bun 02-mount/mount-tags.ts      # securityUiMountTags() and the mount module, over HTTP
bun 02-mount/step-up-page.ts    # securityUi({ stepUp }): the UI's own step-up page, over HTTP
bun 03-idle/idle-timeout.ts     # the idle timeout: Sessions, idleText, the session routes, over HTTP
bun 03-idle/idle-messages.ts    # its wording as kit.idle.* messages, per language
bun run-all.ts                  # every example; prints ok / FAIL
```

No install step: the packages resolve from the repo's root `node_modules`,
and the memory store keeps everything in the process.

| Example | What it shows |
|---|---|
| [`01-screens/permissions.ts`](./01-screens/permissions.ts) | The guide's table "What each element needs", parsed and checked: every row has a gate, every permission it names is one the API checks, the nav gates as it says, and each element that makes one call is refused by the API without its permission (and taken with it), with negative controls for each kind of drift |
| [`02-mount/beside-the-api.ts`](./02-mount/beside-the-api.ts) | `securityUi()` beside `createSecurityApi()` on one adapter, over a real socket: the shell for a client route (never cached, `nosniff`, no referrer), its nonce CSP (`default-src 'self'`, the page's nonce on `script-src`, files-only `style-src`, `frame-ancestors 'none'`, a fresh nonce per page), the configuration it carries (`apiBase`, the documents and the live stream, read from the API), the hashed module and stylesheet with their SRI digests and a year's caching, and the API reached through the configuration (`/meta` as an operator and `401` signed out, the OpenAPI document, the live stream's server-sent events) |
| [`02-mount/mount-tags.ts`](./02-mount/mount-tags.ts) | Mounting the UI in a page of your own, from its router, with no browser: `securityUiMountTags()` (the hashed module and stylesheet with SRI, the `<link>`s with a nonce), the module and the scoped stylesheet served with their digests, the unhashed `/mount.js` (re-exporting the hashed module, an ETag and a `304`) and `/mount.css`, and the UI's own page linking none of it |
| [`02-mount/step-up-page.ts`](./02-mount/step-up-page.ts) | `securityUi({ stepUp: { endpoint } })`, over a real socket: `ui.stepUpUrl` and the `stepUp` it adds to the configuration; `securityStepUpUrl(basePath)`, the same address before the UI exists (a trailing slash normalised, a bad `basePath` the same `ConfigError`), which the API takes as its challenge; a step-up handler on another origin, or under the UI's or the API's `basePath`, refused with a `ConfigError`; the page at `stepUpUrl` behind the UI's own `authorize`, never cached, carrying the handler's path, under the nonce CSP (`connect-src 'self'`, `frame-ancestors 'none'`, no inline script); and the API's `401 step_up_required` naming the page as its `stepUpUrl` |
| [`03-idle/idle-timeout.ts`](./03-idle/idle-timeout.ts) | The idle timeout, over a real socket, the control plane on the example's clock: the `sessions` section in `SECURITY_SECTIONS` (`/sessions`, `sessions:write`), listed by `sectionsFor` for an admin and left out for an operator who may only read (the negative control); `idleText` carried in the page's configuration, and refused with a `ConfigError` for `{duration}` in a title, a blank string or an unknown key; `GET /meta`'s `sessions` true with the host's hooks and false without them (the screen read-only); the page's calls: `GET /session`'s `idle` null while off, then `idle.timeoutMs` 120000 (the length the signed-out screen and `{duration}` show) with `remainingMs` running down, a reported pointer restoring the whole timeout, and two idle minutes later `401 session_expired`, the host's `end` run and `POST /session/end` answering `204` |
| [`03-idle/idle-messages.ts`](./03-idle/idle-messages.ts) | The idle timeout's wording as messages: `kit.idle.warningTitle`, `kit.idle.lockTitle` and `kit.idle.signedOut` in `messages`, per language, the page carrying the reader's (French for `fr-FR`, your English for `en-GB`) with no warning; the deprecated `idleText` still carried, with one warning on the UI's logger naming the `kit.idle.` keys to move each sentence to; a sentence set in both refused with a `ConfigError` naming the key, one set in each accepted, and an argument the English lacks refused |
| [`04-embed/security-console.ts`](./04-embed/security-console.ts) | `<SecurityConsole>` from `@bunnery/ui/security/embed`, bundled by a host React 19 app (`04-embed/helpers/host.tsx`) and driven in headless Chrome: `headers` carrying the host's sign-in, the dark accent from a `theme` object, `sections` leaving Audit and Agents out of the tabs and a host link to a hidden one showing "Not available here", the console's own links handed to `onNavigate`, and a missing `basePath` thrown as a `TypeError` naming `SecurityConsole` to the host's error boundary. Skips without Chrome |
