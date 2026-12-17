# @bunnery/encryption

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/encryption/).

Encrypt a value in the frontend with a **public key**, and decrypt it in the
backend with the **private key**. Whatever sits between the two, such as a
CDN, a load balancer, a request log or an error tracker, sees only an
encrypted string.

It is [HPKE (RFC 9180)](https://www.rfc-editor.org/rfc/rfc9180) on the
platform's own cryptography: WebCrypto in the browser, `node:crypto` and
WebCrypto on the server. Where the browser can, it also protects against a future quantum
computer. No dependency, and nothing to configure about the algorithm.

## Contents

- [What it protects, and what it does not](#what-it-protects-and-what-it-does-not)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Encrypting](#encrypting)
- [Post-quantum protection](#post-quantum-protection)
- [Decrypting](#decrypting)
- [Decrypt and validate in one schema](#decrypt-and-validate-in-one-schema)
- [Keys and rotation](#keys-and-rotation)
- [Errors](#errors)
- [The message format](#the-message-format)
- [What it exports](#what-it-exports)
- [Browser safety and tree-shaking](#browser-safety-and-tree-shaking)

## What it protects, and what it does not

HTTPS already encrypts the connection. This protects a value **between the
place HTTPS ends and your handler**. It does not replace HTTPS.

- **It does not protect against a changed page.** Whoever can alter the
  JavaScript a browser loads can read the value before it is encrypted, or
  swap the public key. A CDN that serves your page is in that position; one
  that only passes API calls on is not, if the key is built into the app.
- **It does not say who sent a value.** Anyone can encrypt with a public key.
  Sessions, tokens and CSRF protection are still needed, and so is validation.
- **It does not stop a value from being sent again.** An encrypted string
  copied from one request decrypts in another, for the same purpose.
- **Only the value is hidden.** The URL, the headers, the other fields and the
  value's approximate size stay visible.
- **A stolen private key opens everything ever encrypted for it.** Rotate keys,
  and destroy the old ones.

## Requirements

- **Server:** Bun 1.4.2 or later (`engines.bun: ">=1.4.2"`).
- **Browser:** Chrome 133, Firefox 130 or Safari 17, or later, on a page
  served over HTTPS or from localhost: browsers offer their cryptography
  nowhere else. [Post-quantum protection](#post-quantum-protection) needs a
  newer one.
- **`@types/bun` 1.4.2 or later** and **TypeScript** 5.9 or later: optional
  peers, for type-checking only.
- **No dependency**: installing it installs nothing else.

## Installation

```bash
bun add @bunnery/encryption
bunx @bunnery/encryption keygen
```

The second command prints a key pair as two environment lines. It writes
nothing to disk:

- `ENCRYPTION_PRIVATE_KEYS` (`bxk1.…`) goes in the server's secret store.
  Never commit it, and never send it to a browser.
- `ENCRYPTION_PUBLIC_KEY` (`bxp1.…`) is for the frontend, and is not a secret.

The names are suggestions: the package reads no environment variable.

## Usage

In the frontend:

```ts
import { createEncryptor } from "@bunnery/encryption";

const encryptor = createEncryptor({ publicKeys: PUBLIC_KEY }); // "bxp1.…"

const card = await encryptor.encrypt("4242 4242 4242 4242", { purpose: "card" });
await fetch("/profile", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "Ada", card }), // card is an encrypted string
});
```

On the server:

```ts
import { BunHttpAdapter, validate } from "@bunnery/common";
import { createDecryptor, encrypted } from "@bunnery/encryption/server";
import { z } from "zod";

const decryptor = createDecryptor({ keys: Bun.env.ENCRYPTION_PRIVATE_KEYS! });

const Profile = encrypted(
  decryptor,
  z.object({ name: z.string(), card: z.string().min(12) }),
  { fields: { card: "card" } }, // the field, and its purpose
);

const app = new BunHttpAdapter();
app.post("/profile", validate({ body: Profile }), (req, res) => {
  req.body.card; // "4242 4242 4242 4242", decrypted and validated
  res.json({ ok: true });
});
```

## Encrypting

`createEncryptor(options)` takes:

| Option | Type | Default | Meaning |
|---|---|---|---|
| `publicKeys` | a string, a list, or a function that returns either | required | The server's public key, `bxp1.…`. Of several, the first is used |
| `audience` | `string` | none | A name both sides agree on, such as `"shop-production"`. A message for one audience does not open in another |

**Build the public key into the app.** A key fetched when the page runs can be
swapped by whoever can alter that answer. A function is called on the first
use, once; after a failure the next call tries again.

`encryptor.encrypt(value, { purpose })` resolves to an `Encrypted<T>`, a
base64url string.

- **`value`** is anything JSON can hold, or bytes: a `Uint8Array` or an
  `ArrayBuffer`, which come back as a `Uint8Array`. JSON's rules apply, so a
  `Date` arrives as its string, and a field that is `undefined` is left out.
  What JSON would empty without saying so is refused with a `TypeError`,
  wherever it is in the value: a `Blob`, a `Map`, a `Set`, a promise without
  its `await`, or bytes inside an object.
- **`purpose`** says what the value is for, in 1 to 256 characters. It is
  sealed inside the message, so a value encrypted as a `"pin"` is refused where
  a `"card"` is expected.
- **Each call gives another string**, even for the same value, so encrypted
  values cannot be compared, searched or used as a key.
- **The size stays visible.** The message is a third larger than the value,
  plus about 1,600 characters, or 150 without post-quantum protection: make a
  database column wide enough. Pad a value whose length is itself a secret.

`Encrypted<T>` is a string type of its own: a request typed with it does not
compile when the plain value is passed by mistake.

## Post-quantum protection

A large enough quantum computer, which nobody has yet, would break X25519, the
exchange behind most encryption on the web. A message copied today could then
be read. So each message is encrypted with **two** exchanges at once, X25519
and ML-KEM-768, the post-quantum standard of the US institute NIST
(FIPS 203), and reading it means breaking both.

**The browser must have ML-KEM**, which Chrome does from version 155. Where it
is missing (in December 2026: Safari, and Firefox unless a setting is changed),
the message uses X25519 alone. The encryptor picks for each message, and the
choice is sealed in it: nobody on the way can turn the protection off. A
damaged key is an error, never a reason to use less.

- **`decryptor.stats()` counts both kinds**, so you can see how many of your
  visitors have it.
- **`requirePostQuantum: true`** on the decryptor refuses the others, with the
  code `POST_QUANTUM_REQUIRED`. It refuses them **on arrival**: the message,
  encrypted with X25519 alone, has already travelled. So it tells you, and the
  sender, that the protection was missing; it does not take a copy back.

The exchange is the one the IETF is standardising for HPKE, named
MLKEM768-X25519 or X-Wing. It is a draft, with a registered number, and its
parts are finished standards. No browser or Bun API used here is certified
(FIPS 140): ask for that separately if a rule you follow requires it.

## Decrypting

`createDecryptor(options)`, from `@bunnery/encryption/server`, takes:

| Option | Type | Default | Meaning |
|---|---|---|---|
| `keys` | a string, a list, or a function that returns either | required | The private keys, `bxk1.…`, the current one first. One string may hold several, separated by commas or white space |
| `audience` | `string` | none | The same name as the encryptor's |
| `requirePostQuantum` | `boolean` | `false` | Refuse a message without [post-quantum protection](#post-quantum-protection) |

```ts
const card = await decryptor.decrypt(req.body.card, { purpose: "card" });
```

The answer is `unknown`: whoever has the public key can encrypt anything, so
validate it. A message that does not decrypt throws a
[`DecryptionError`](#errors).

Keys given as text are checked at once, so a wrong one stops the server as it
starts. A function, for a secret manager, is called on the first use. It is
called again when a message names a key it did not return, at most once every
10 seconds. One that has not answered after 10 seconds has failed; a first
call that failed is repeated after a second.

## Decrypt and validate in one schema

`encrypted(decryptor, schema, options)` is a
[Standard Schema](https://standardschema.dev) that decrypts and then validates
with `schema`, which describes the plain data. It goes wherever one is
accepted, such as @bunnery/common's `validate()`. `schema` may come from zod,
valibot, arktype, yup or any other Standard Schema library.

| Option | What is encrypted |
|---|---|
| `{ fields: { card: "card", "address.street": "street" } }` | Those fields of an object, each with its purpose. A path with dots reaches into nested objects, not into lists |
| `{ purpose: "card" }` | The whole value: one encrypted string |

Wrap the object, not the field: a library such as zod accepts only its own
schemas inside `z.object()`.

- A field that is absent or `null` is left to `schema` to accept or refuse.
- A field that does not decrypt is a validation issue at its path, so the route
  answers as it does for any invalid body. `schema` is then not run.
- A value that decrypts and that `schema` refuses is an issue that says
  **where, not why**. Libraries quote the value (`must be digits (was "4242")`),
  and issues end up in logs and answers. Check the value in the form as well,
  before it is encrypted, where you can say why.
- The other fields keep their own messages when those owe nothing to the
  encrypted ones. To know, the schema is run a second time on the value as it
  was sent, and only a message it repeats word for word is kept. So when another
  field is refused as well, an effect in `schema`, such as a database query,
  happens twice.
- **What `schema` throws is replaced** by an error that says where it was
  thrown, without its message. Keeping a value out of what your own code logs,
  remembers between two runs, or rejects with in the background is up to you:
  zod reports an async check that rejects on its own, outside `encrypted()`.
- An object on the way to an encrypted field must be an object: a list or a
  string in its place is refused, since the field could be in it unencrypted.
- A failure to load the keys is thrown: it is the server's fault, not the
  sender's. So is a message for a key the ring does not have while the keys
  cannot be loaded again.
- The input type has `Encrypted<…>` in place of each field, and the output type
  is `schema`'s. A path the schema does not have does not compile, nor does a
  key with a dot in its own name. In a generic function, where the schema's
  fields are not known yet, pass `fields` as a variable of the type
  `EncryptedFields`.
- Its JSON Schema, when `schema` can make one, describes what is really sent, so
  an OpenAPI document does too.

## Keys and rotation

A key's text holds its kind, its id, its bytes (32 for a private key, and 1,248
for a public one, about 1,700 characters) and a checksum, so a key damaged by a
copy is refused at once.

```text
bxk1.<id>.<base64url>    private
bxp1.<id>.<base64url>    public
```

The id (1 to 32 letters, digits, `_` or `-`) is in every message, in clear, so
the server knows which key to use. `keygen` names a key after the day;
`--id <id>` chooses the name.

`createEncryptor` refuses a private key by its prefix, and so does
`createDecryptor` a public one. `bxk1.` is also what to look for in a secret
scanner.

To replace a key:

1. Add the new private key **in front**:
   `ENCRYPTION_PRIVATE_KEYS=bxk1.new.…,bxk1.old.…`. Deploy the server.
2. Put the new public key in the frontend, and deploy it.
3. When nothing uses the old key, remove it, and restart the server.
   `decryptor.stats()` says when: for each key, its `id`, whether it is
   `current`, how many messages it `opened` in this process, how many of those
   had `postQuantum` protection, and `lastOpenedAt`.

**Removing a key takes a restart**, also when a function loads the keys: it is
asked again for a key that is missing, never to learn that one is gone. For a
stolen key, restart at once. Anyone can still encrypt with an old public key, so
`lastOpenedAt` may keep moving after your own frontend has changed.

Values you **stored** encrypted need their key for as long as you keep them.
Decrypt and encrypt them again before you remove it.

`generateEncryptionKeys({ id? })` does in code what `keygen` does.

## Errors

| Error | `code` or `reason` | Meaning |
|---|---|---|
| `DecryptionError` | `MALFORMED` | Not a message of this format: usually a value sent in plain text |
| | `UNKNOWN_KEY` | Encrypted with a key that is not in the ring: a retired one, or another environment's |
| | `DECRYPTION_FAILED` | Changed on the way, encrypted for another `audience`, or with another key of the same id |
| | `WRONG_PURPOSE` | It opened, and was encrypted for another purpose |
| | `POST_QUANTUM_REQUIRED` | Encrypted with X25519 alone, and the decryptor has `requirePostQuantum` |
| `EncryptionUnsupportedError` | `insecure-context` | The page is not served over HTTPS or from localhost |
| | `algorithm` | The browser is older than X25519 in WebCrypto |
| `TypeError` | | A wrong key, option or value: a mistake in the code |

- **A `DecryptionError` is the sender's error**: answer it with a `400`. Its
  message never holds a key, a value or the reason a decryption failed.
- **Nothing falls back to plain text.** When `encrypt()` throws, nothing was
  sent: show the person that their browser cannot be used.

## The message format

For a client in another language, and for a review. Integers are big-endian.

```text
message  "BX" | version 1 | suite | key id length | key id | enc | records
record   u32 length | ciphertext and tag
content  u16 length | JSON head | the value's bytes
head     {"purpose":"card","type":"json"}      type is "json" or "bytes"
```

- **The suite** is HPKE base mode with HKDF-SHA256 and AES-256-GCM, and one of
  two exchanges: `1` is DHKEM(X25519, HKDF-SHA256), whose `enc` is 32 bytes,
  and `2` is MLKEM768-X25519 (KEM id `0x647a`), whose `enc` is 1,120.
- **A key pair** is one 32-byte secret. Each suite's private key is
  HMAC-SHA256 of a label with that secret as the HMAC key:
  `bunnery/encryption/1 mlkem768-x25519` gives suite 2's 32-byte key, and
  `bunnery/encryption/1 x25519` gives suite 1's. The public key is suite 2's
  1,216 bytes, then suite 1's 32.
- **A key's text** is `<kind>.<id>.` and the base64url of its bytes followed by
  their checksum: the CRC-32 (the one zip and PNG use) of `<kind>.<id>.` and the
  bytes. It finds accidents; it proves nothing about who made the key.
- **HPKE's `info`** is `bunnery/encryption/1`, a zero byte, every byte of the
  message before `enc`, then the `audience` in UTF-8.
  A message changed anywhere does not open.
- **The content** is cut into records of 64 KiB, of which only the last may be
  shorter, and none is empty. Record `n` is HPKE's
  message `n`, with one byte of associated data: `1` for the last record, `0`
  for the others. A record cannot be changed, moved, repeated or removed.
- **As text**, a message is unpadded base64url, and each has one spelling.

Suite 1 is tested against RFC 9180's test vector on both sides. Suite 2 is tested
against the IETF draft's on the receiving side and for the key schedule: that
vector uses another cipher, and no platform lets the sending side repeat it.
Both suites are tested in both directions against `@hpke/core`, another
implementation.

## What it exports

| Entry | Names |
|---|---|
| `@bunnery/encryption` | `createEncryptor`, `DecryptionError`, `EncryptionUnsupportedError`; types `Encryptor`, `EncryptorOptions`, `Encrypted`, `KeySource`, `PurposeOptions`, `DecryptionErrorCode` |
| `@bunnery/encryption/server` | `createDecryptor`, `encrypted`, `generateEncryptionKeys`, `DecryptionError`; types `Decryptor`, `DecryptorOptions`, `KeyUsage`, `EncryptedSchema`, `EncryptedFields`, `WithEncrypted`, `EncryptionKeys`, and the shared ones |
| `bunnery-encryption` | the command: `keygen [--id <id>]` |

## Browser safety and tree-shaking

- **The main entry has no server API.** It imports no `node:` or `bun:`
  module and nothing from `/server`, where the private keys are. Never import
  `@bunnery/encryption/server` in frontend code.
- **ESM, named exports, no side effects**: `package.json` declares
  `"sideEffects": false`. An app that imports `createEncryptor` alone gains
  about 7 kB minified.
- **TypeScript source.** The runtime entry is the package's `.ts` source
  (`lib/`), with built declarations in `dts/` for the type checker. Bun runs it
  directly; for a browser, use a bundler that compiles TypeScript from
  `node_modules`, such as `Bun.build` or esbuild.
