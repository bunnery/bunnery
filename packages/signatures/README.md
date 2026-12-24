# @bunnery/signatures

> **Being built.** This package is new in 4.4.0, and its parts land one by
> one. This README describes what has landed: the pieces a signed request is
> built from. Signing, verifying, DPoP proofs and client assertions follow.

Signed HTTP requests, for a Bun server and a browser alike: the signature
base of RFC 9421 (HTTP Message Signatures), its `Signature-Input` field,
`Content-Digest` (RFC 9530) and JWK thumbprints (RFC 7638). No dependency,
and nothing runs when it is imported.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [The signature base](#the-signature-base)
- [Reading and writing Signature-Input](#reading-and-writing-signature-input)
- [Content-Digest](#content-digest)
- [JWK thumbprints](#jwk-thumbprints)
- [Limits](#limits)
- [What it exports](#what-it-exports)
- [Browser safety and tree-shaking](#browser-safety-and-tree-shaking)

## Requirements

- **Bun 1.4.2 or later** on the server. The root entry runs in any browser
  with WebCrypto, which browsers offer on HTTPS pages only.
- **TypeScript 5.9, 6.0 or 7.0**, if you type-check.

## Installation

```sh
bun add @bunnery/signatures
```

## The signature base

A signature covers a list of a request's **components**: derived ones such as
its method (`@method`) and the URL it is sent to (`@target-uri`), and fields
by their lower-case name (`content-type`). The **signature base** is the text
that is signed: one line per component, then the signature's parameters.
Signer and verifier each build it, and the signature only verifies when the
two texts are the same byte for byte.

```ts
import { signatureBase } from "@bunnery/signatures";

const request = new Request("https://api.example.com/orders?page=2", {
  method: "POST",
  headers: { "content-type": "application/json" },
});
console.log(
  signatureBase(request, {
    components: ["@method", "@target-uri", "content-type"],
    params: { created: 1700000000, keyid: "k1" },
  }),
);
// "@method": POST
// "@target-uri": https://api.example.com/orders?page=2
// "content-type": application/json
// "@signature-params": ("@method" "@target-uri" "content-type");created=1700000000;keyid="k1"
```

- **`signatureBase(message, input)`** takes a `Request`, or any object with
  its `method`, absolute `url` and `headers`. On a server, pass the URL the
  client addressed, not the one a proxy forwarded to: behind a proxy that
  ends TLS, `request.url` starts with `http:` and names the internal host.
- **When a signature does not verify, print the base on both sides** and
  compare them line by line. The usual cause is `@target-uri`: sign the
  public URL you send to, with its query in the order you send it. A query
  re-ordered after signing, or a trailing slash added, breaks the signature.
- **It throws an `Error`** when the base cannot be built: a covered field the
  request does not have, a component listed twice, `@signature-params`
  listed as a component, a component that is not supported, or a value with
  a character that is not printable ASCII (so a value cannot forge a line).

The derived components are `@method`, `@target-uri`, `@authority` (the host
in lower case, without the default port), `@scheme`, `@request-target`,
`@path` (before percent-decoding) and `@query` (`?` alone when there is no
query). A field sent several times is joined with `, `, as `Headers` joins
it.

## Reading and writing Signature-Input

```ts
import { parseSignatureInput, serializeSignatureInput } from "@bunnery/signatures";

const inputs = parseSignatureInput(
  'sig1=("@method" "@target-uri");created=1700000000;keyid="k1";tag="partner"',
);
inputs?.get("sig1")?.params.keyid; // "k1"

serializeSignatureInput({
  components: ["@method", "@target-uri"],
  params: { created: 1700000000, keyid: "k1" },
}); // '("@method" "@target-uri");created=1700000000;keyid="k1"'
```

- **`parseSignatureInput(field)`** reads the field into its signatures, by
  label, in the order sent: each with its `components`, its `params`
  (`created`, `expires`, `nonce`, `keyid`, `alg`, `tag`) and `value`, the
  member as `@signature-params` holds it. Parameters keep the order they were
  sent in, and an unknown parameter stays in `value`: re-ordering them
  breaks the signature. It answers `undefined` for a field that does not
  parse, a parameter of the wrong type, a label given twice, more than four
  signatures, or more than 8,192 characters.
- **`serializeSignatureInput({ components, params })`** writes one member's
  value, without its label; the field is `sig1=` and that. Parameters are
  written in the order of `params`' keys. It throws a `TypeError` for a
  component name that is not in lower case, a component listed twice, a
  time that is not a whole, positive number of seconds, or a string with a
  character other than printable ASCII.
- **A label carries no meaning.** A proxy may rename it. To tell several
  signatures apart, give each a `tag`.

## Content-Digest

```ts
import { contentDigest } from "@bunnery/signatures";

await contentDigest('{"hello": "world"}\n'); // "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:"
await contentDigest(bytes, "sha-512");
```

- **`contentDigest(body, algorithm?)`** is the `Content-Digest` field value
  of the body: `"sha-256"` (the default) or `"sha-512"`, the two algorithms
  RFC 9530 lists as active. Others, such as `md5`, are refused: they must not
  be used where a digest is signed.
- **The digest is of the bytes as sent.** With a content coding such as
  gzip, it is of the coded bytes. A string is its UTF-8 bytes.
- `fetch` neither adds nor checks the field: set it yourself, and cover it
  in the signature so the body cannot be changed.

## JWK thumbprints

```ts
import { jwkThumbprint } from "@bunnery/signatures";

await jwkThumbprint(await crypto.subtle.exportKey("jwk", keyPair.publicKey));
// 43 characters of base64url
```

- **`jwkThumbprint(jwk)`** is a key's SHA-256 thumbprint (RFC 7638): its
  fingerprint, the same for the public and the private half. It is what a
  DPoP-bound token's `cnf.jkt` holds, and it can serve as a registered key's
  id. Keys of type `OKP` (Ed25519), `EC` and `RSA`; other members, such as
  `alg` and `kid`, do not count.
- **Do not hash the JSON yourself.** Only the required members count, in
  alphabetical order, without whitespace; `JSON.stringify` of the key gives
  another value.

## Limits

- **Components with parameters** (`"content-type";sf`, `"@query-param";name="id"`)
  are not supported: `parseSignatureInput()` answers `undefined` for a field
  with one, and `signatureBase()` throws for `@query-param`.
- **Requests only**: there is no `@status`, which only a response has.
- **A Structured Fields decimal** is not read: no field here holds one.

## What it exports

| Entry | Runs in | What |
|---|---|---|
| `@bunnery/signatures` | a browser, Bun | `signatureBase`, `parseSignatureInput`, `serializeSignatureInput`, `contentDigest`, `jwkThumbprint`; the types `SignatureInput`, `SignatureParams`, `SignedMessage` |

## Browser safety and tree-shaking

The root entry reaches no `node:*` or `bun` module and no other package, and
runs on WebCrypto. `package.json` declares `"sideEffects": false`, and a test
holds it true: an app that only digests a body bundles to under 1 KB.
