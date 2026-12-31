# The sign-in pages: `@bunnery/ui/auth`

`authUi()` serves sign-in pages for your app's own better-auth instance:
sign in, sign up, two-factor, the e-mailed links' landings, and the
account pages. They read what the instance serves when they are made
(`describeAuth()` from `@bunnery/auth/ui`, with no secret), so they show
only the ways in and the fields that work, and check each field with the
server's own rules first. The options, the CAPTCHA, the mount and the
embed are in the README's [Sign-in pages](../README.md#sign-in-pages-auth).

## Install

```sh
bun add @bunnery/ui @bunnery/auth better-auth
```

`@bunnery/auth` and `better-auth` are optional peers of @bunnery/ui that
only the `/auth` entries need.

## Mounting

```ts
import { BunRouter } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth"; // your betterAuth({...})

const app = new BunRouter();
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/app" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth); // better-auth at /api/auth
```

The pages may not sit at or under better-auth's own base path, where
better-auth answers every request.

**Encrypted sign-ins.** With better-auth behind `encryptedRoute()` of
`@bunnery/encryption/http` (in `mountAuth`'s `before`), give the pages the
decryptor's public key, and every call they make to better-auth is
encrypted, and its answer opened: the passwords and codes the person types
cross the wire sealed.

```ts
const ui = authUi({ auth, basePath: "/auth", encryption: { publicKeys: PUBLIC_KEY } }); // "bxp1.…"
```

Leave the routes a browser opens from a link out of that `encryptedRoute()`
(the confirmation, reset and sign-in-link e-mails, a provider's redirect
back), since a link cannot be encrypted. See [Encrypting a served page's
requests](../README.md#encrypting-a-served-pages-requests) for the whole
set-up.

### Which pages show

Each page shows when the instance serves what it needs; otherwise its
address answers "Page not found", and no link leads to it. The third
column is the part of `describeAuth()`'s answer the page reads, and the
`pages` column the `authUi()` option that hides a page the instance
serves.

This table is parsed and checked by
[`examples/ui/auth/01-pages/pages.ts`](../../../examples/ui/auth/01-pages/pages.ts):
every row must name a page the UI serves, each described condition must be
true on an instance with what the row names and false on one without it,
and the page's own code must read that condition. A row changed here is a
change to that example.

| Page | Shows when | Described as | Hidden by |
|---|---|---|---|
| `/sign-in` | always | — | — |
| `/sign-up` | `emailAndPassword` is on and `disableSignUp` is not set | `signUp.enabled` | `pages.signUp` |
| `/check-email` | always | — | — |
| `/forgot-password` | `emailAndPassword.sendResetPassword` is set | `password.reset` | `pages.forgotPassword` |
| `/reset-password` | always | — | — |
| `/verify-email` | always | — | — |
| `/sign-out` | always | — | — |
| `/two-factor` | the `twoFactor()` plugin is on | `twoFactor.enabled` | — |
| `/sign-in/link` | the `magicLink()` plugin is on | `signIn.magicLink` | — |
| `/sign-in/code` | the `emailOTP()` plugin is on | `signIn.emailCode` | — |
| `/account` | always | — | — |
| `/account/security` | always | — | — |
| `/account/sessions` | always | — | — |
| `/account/organizations` | the `organization()` plugin is on | `organization.enabled` | — |
| `/accept-invitation/:id` | the `organization()` plugin is on | `organization.enabled` | — |
| `/account/two-factor` | the `twoFactor()` plugin is on | `twoFactor.enabled` | — |
| `/confirm` | always | — | — |
| `/error` | always | — | — |

Within a page the same rule holds: "Continue with …" only for the social
providers configured, "Sign in with a passkey" only with the `passkey()`
plugin (and a browser with passkeys), a username accepted beside the
e-mail address only with the `username()` plugin, "Forgot password?" only
where `/forgot-password` shows, and the account pages' menu lists only the
pages above that show.

## The e-mails and texts sign-in sends

Your app sends every message through better-auth's own callbacks, and the
pages decide where the links land by the address they give better-auth. So
most callbacks send the `url` better-auth gives, untouched; two need a link
your app builds with `authUiLinks()` (or `ui.links`), with `origin` set so
the link is absolute.

| Callback | Given | Send | Lands on |
|---|---|---|---|
| `emailAndPassword.sendResetPassword` | `{ user, url, token }` | `url` | better-auth's reset route, then `/reset-password?token=…` |
| `emailVerification.sendVerificationEmail` | `{ user, url, token }` | `url` | better-auth's verify route, then `/verify-email` |
| `magicLink({ sendMagicLink })` | `{ email, url, token }` | `url` | better-auth's verify route, then the page the person was going to, or `/error` once it has expired |
| `user.changeEmail.sendChangeEmailConfirmation` | `{ user, newEmail, url, token }` | `url` | `/account/security` |
| `organization({ sendInvitationEmail })` | `{ id, email, role, organization, inviter }` | `links.invitation(id)` | `/accept-invitation/<id>` |
| `onAPIError.errorURL` | (an option) | `links.error` | `/error` |
| `twoFactor({ otpOptions: { sendOTP } })` | `{ user, otp }` | the code, by e-mail or text | typed into `/two-factor` |
| `emailOTP({ sendVerificationOTP })` | `{ email, otp, type }` | the code | typed into `/sign-in/code` |

```ts
import { authUiLinks } from "@bunnery/ui/auth";

const links = authUiLinks({ basePath: "/auth", origin: "https://app.example.com" });

async function mail(to: string, subject: string, link: string) {
  // mailer is your app's own.
  await mailer.send({
    to,
    subject,
    text: `${subject}: ${link}\n\nIf you didn't ask for this, ignore this e-mail.`,
  });
}

const auth = betterAuth({
  onAPIError: { errorURL: links.error },
  emailAndPassword: {
    enabled: true,
    sendResetPassword: ({ user, url }) => mail(user.email, "Reset your password", url),
  },
  plugins: [
    organization({
      sendInvitationEmail: ({ id, email }) =>
        mail(email, "You're invited", links.invitation(id)),
    }),
  ],
});
```

A text carries the code and nothing else, so the phone offers to fill it
in: `123456 is your Example code.`

## Brand and words

- **`brand`**: `{ name, logo?, logoDark?, homeUrl? }`. The name joins the
  tab's title; a logo is a path on your origin or a `data:image/svg+xml`
  URL, since the pages' CSP allows images from nowhere else.
- **`theme`**: the colour tokens every @bunnery/ui UI shares, light and dark
  ([Colour themes](../README.md#colour-themes)).
- **Words**: every word is a message under `auth.*` (and the kit's `kit.*`),
  which `messages` replaces by locale and key:

  ```ts
  authUi({
    auth,
    messages: { en: { "auth.signIn.title": "Welcome back", "auth.fields.emailPlaceholder": "ada@example.com" } },
  });
  ```

  `bun run i18n:extract` in @bunnery/ui writes the English, with a note on
  each message, for a translator.
- **better-auth's errors** are worded by their code, under `auth.errors.`
  (`auth.errors.INVALID_EMAIL_OR_PASSWORD`); a code the pages have no words
  for shows a general message, never better-auth's English.
- **Other languages**: the language options are every UI's
  ([Language and direction](../README.md#language-and-direction)). With
  your app's `createI18n()` instance and a translator as `i18n`, the text a
  language lacks is machine-translated, by default only what a reader's
  page shows (`machineTranslation: "on-demand"`; `"ahead"` asks for every
  page's text in each language once, `"off"` never asks). A host that
  bundles the pages (`@bunnery/ui/auth/embed`) bundles with code
  splitting: the pages' whole English, which `"ahead"` sends, is an
  `import()`, inlined in every mode by a build without splitting.
- **Your own fields**: `fields` sets how a sign-up or profile field reads
  (`label`, `placeholder`, `help`, `order`, `hidden`); its rules are the
  server's own, declared with `authFields()` from `@bunnery/auth/fields`.
- **Your own fields' messages in other languages**: a rule's message that
  names a key in `authFields()` (`messages: { maxLength: { key:
  "app.fields.companyTooLong" } }`) is looked up in the language shown,
  before sending and in the server's answer alike, with the rule's values
  as arguments: `{limit}` for a length or a range, `{step}` for a step,
  where the English names them. Where the language has no text for the key,
  the field's English shows.

  ```ts
  authUi({
    auth,
    messages: { fr: { "app.fields.companyTooLong": "{limit} caractères au plus." } },
  });
  ```

  `authUi()` reads the keys from the instance's fields when it is called,
  so a message for a key no field names, or one naming a value its English
  does not, is refused there; an app's `i18n` is given each key's English
  to translate. A field may not take one of the pages' own keys
  (`auth.*`), and one key may word only one message.
