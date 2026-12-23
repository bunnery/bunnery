# Evidence for the sign-in UI plan ([`../../auth.md`](../../auth.md))

Run on 2026-12-24 from the repository root of `develop` at `85e88ca8`, on
Bun 1.5.0+9749a871a, Linux x64, against the root install: `better-auth`
1.7.27, `@better-auth/core` 1.7.27, `@better-auth/passkey` 1.7.27, zod 4.6.1.
Each probe builds better-auth instances in memory (`fixture.ts`: better-auth's
memory adapter, every plugin a sign-in UI could show, each e-mail and SMS
callback recording what it was given) and calls them through `auth.handler`
with real `Request`s, so better-auth's origin check, callback-URL checks and
rate limiter run as they do behind `mountAuth`. Probe 4 uses @bunnery/auth's
`bunSqlAdapter` over SQLite instead. Behaviour and bytes only; no speed was
measured.

Tokens, TOTP secrets, backup codes and OAuth `state` values in the outputs
were replaced with `<token>`, `<secret>`, `<codes>` and `<state>` after the
run (they came from throwaway in-memory instances, but are token-shaped).

| File | What it shows | Re-run |
|---|---|---|
| [`fixture.ts`](fixture.ts) | the probes' instance: email and password (min 10, max 64), e-mail verification, GitHub as a social provider, six `additionalFields` (one with a zod `validator`, one `input: false`), and `openAPI`, `twoFactor` (with OTP), `passkey`, `magicLink`, `emailOTP`, `phoneNumber`, `username`, `organization` | imported by the others |
| [`routes.ts`](routes.ts), [`routes.out.txt`](routes.out.txt) | **87 endpoints** with that plugin set, each with its method; the open-api document lists 85 paths; what `auth.options` and `auth.$context` tell a caller about the instance (plugin ids, social provider ids, password lengths, `additionalFields`, trusted origins, base URL) | `bun docs/plans/bun-ui/evidence/auth-ui/routes.ts` |
| [`behaviour.ts`](behaviour.ts), [`behaviour.out.txt`](behaviour.out.txt) | account enumeration (sign-up of an existing address answers `422 USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL` without `requireEmailVerification`, and `200` with a synthetic user with it; sign-in and password reset answer alike for a missing account); the origin check (`403 INVALID_ORIGIN` for an untrusted `Origin`, `403 MISSING_OR_NULL_ORIGIN` for none with a cookie); callback URLs (relative and trusted pass; `https://evil…`, `//evil…` and `javascript:` refused `403 INVALID_CALLBACK_URL`; `redirectTo` on reset `403 INVALID_REDIRECT_URL`); custom fields (only a `validator` is enforced: `400 VALIDATION_ERROR` with the first issue's message and **no field name**; `input: false` gives `400 FIELD_NOT_ALLOWED`; unknown keys are dropped); the links each sender is given (verify-email, reset, magic link: better-auth URLs carrying the UI's `callbackURL`; an invitation: only its id); the reset link's `302` to `callbackURL?token=` and `?error=INVALID_TOKEN`; `/error` redirecting to `onAPIError.errorURL`; the rate limiter's `429` | `NODE_ENV=production bun docs/plans/bun-ui/evidence/auth-ui/behaviour.ts` |
| [`fields-and-2fa.ts`](fields-and-2fa.ts), [`fields-and-2fa.out.txt`](fields-and-2fa.out.txt) | **wrong-typed values are stored as sent**: `plan: "enterprise"` for `["free", "team"]`, `seats: "many"` for `number`, `marketing: "yes"` for `boolean` (filed as better-auth/better-auth#13604); zod 4.6's `~standard.jsonSchema.input()` describes a validator as JSON Schema (`minLength`, `maxLength`, `pattern`, `enum`); the `429` carries `x-retry-after` (seconds), not `Retry-After`; with an authenticator verified, sign-in answers `{ twoFactorRedirect: true, twoFactorMethods: ["totp", "otp"] }` **without the `url` it was given** and sets the two-factor cookie; a backup code finishes the sign-in; the cookie is spent after | `NODE_ENV=production bun docs/plans/bun-ui/evidence/auth-ui/fields-and-2fa.ts` |
| [`fields-sqlite.ts`](fields-sqlite.ts), [`fields-sqlite.out.txt`](fields-sqlite.out.txt) | the same wrong-typed sign-up on @bunnery/auth's `bunSqlAdapter` over SQLite: `200`, the strings stored in the typed columns | `NODE_ENV=production bun docs/plans/bun-ui/evidence/auth-ui/fields-sqlite.ts` |
| [`plugin-options.ts`](plugin-options.ts), [`plugin-options.out.txt`](plugin-options.out.txt) | what each plugin object exposes on `auth.options.plugins`: its `id`, and its `options` object only where the plugin keeps one (`two-factor`, `magic-link`, `email-otp`, `phone-number`, `organization`, `captcha`; not `passkey`, `username`, `open-api`); the captcha plugin's `provider` (its `secretKey` sits beside it, so a description must pick fields, never copy the object) | `bun docs/plans/bun-ui/evidence/auth-ui/plugin-options.ts` |
| [`sizes.out.txt`](sizes.out.txt) | bytes: the idle mount (`app/idle/mount.tsx`, React bundled, no TanStack Query) is 243,206 B (76,165 gzipped); React and React DOM alone 211,271 B (65,274) | `bun build <file> --minify --target browser --outdir <scratch>` |

## Read, not run

- `node_modules/better-auth/dist/db/schema.mjs`, `parseInputData`: the
  declared `type` of an additional field is never checked; `validator.input`
  runs when given (synchronous only: an async one is a `500
  ASYNC_VALIDATION_NOT_SUPPORTED`), then `transform.input`, else the value is
  copied.
- `node_modules/better-auth/dist/api/middlewares/origin-check.mjs`: a sign-in
  without cookies is checked by Fetch Metadata (`Sec-Fetch-Site: cross-site`
  with `Sec-Fetch-Mode: navigate` is `403
  CROSS_SITE_NAVIGATION_LOGIN_BLOCKED`), else by `Origin` or `Referer`.
- `node_modules/better-auth/dist/api/routes/session.mjs:340` and
  `account.mjs:277`, `@better-auth/passkey/dist/index.mjs:172,410`: `GET
  /list-sessions`, `POST /unlink-account` and passkey registration need a
  session younger than `session.freshAge` (default one day): `403
  SESSION_NOT_FRESH`; `update-user.mjs:344`: `/delete-user` without a
  password answers `400 SESSION_EXPIRED` past it.
- `node_modules/@better-auth/core/dist/error/codes.mjs` and
  `better-auth/dist/plugins/two-factor/error-code.mjs`: the error codes the
  UI maps to its own text (plan §10.3).
- `node_modules/@better-auth/core/dist/db/type.d.mts`: `DBFieldAttributeConfig`
  (`type`, `required`, `input`, `returned`, `defaultValue`, `validator`).
- `node_modules/@better-auth/passkey/package.json`: its client depends on
  `@simplewebauthn/browser` ^13.3.0.
