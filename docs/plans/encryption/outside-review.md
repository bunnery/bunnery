# Brief for the outside review of `@bunnery/encryption`

For somebody who reviews cryptographic protocols and has not worked on this
package. The package is marked as a preview until it is done.

## What it is

Public-key encryption between a web page and its API, on top of HTTPS. It hides
values from what sits between the two: a CDN, a gateway, a proxy, their logs.
TypeScript, no dependency. The sender uses WebCrypto (browsers and Bun), the
receiver `node:crypto` in Bun.

Four things use one core:

| Part | What it does | Where |
|---|---|---|
| Values | `encrypt(value, { purpose })` gives text, for a field or a database | `packages/encryption/lib/{format,hpke,encryptor}.ts`, `lib/server/{hpke,decryptor}.ts` |
| Requests and replies | a whole HTTP exchange | `lib/{fetch,reply}.ts`, `lib/http/**`, `lib/server/reply.ts` |
| WebSocket channels | every message, both ways | `lib/{channel,channelFormat}.ts`, `lib/server/channel.ts`, `packages/common/lib/utils/secureSockets.ts` |
| NestJS | the same, for controllers and gateways | `packages/nest/lib/encryption/**`, `packages/nest/lib/gatewayEncryption.ts` |

The package is about 5,000 lines with comments. About 2,000 of them are the core:
`format.ts`, the two `hpke.ts`, the two `reply.ts` and the channel files.

## What is standard, and what is ours

| Standard | Ours: please look here first |
|---|---|
| HPKE (RFC 9180), base mode, HKDF-SHA256, AES-256-GCM | The framing: header bytes in `info`, 64 KiB records, one byte of associated data that marks the last |
| X25519, and the MLKEM768-X25519 hybrid (KEM `0x647a`, an IETF draft) | One 32-byte secret from which the private keys of both suites are derived with HMAC-SHA256 |
| The reply's key as Oblivious HTTP derives it (RFC 9458, 4.4) | Our label for the export, many records under one reply key, and a reader that tries both values of the last-record byte |
| | The channel: the server adds 32 random bytes, four secrets are derived, the counter is not sent |
| | What is sealed beside the body (method, path, query, status, type), and what is not (host, headers, cookies) |

The exact bytes are in "The message format" of `packages/encryption/README.md`,
and those of channels in "Encrypted WebSocket channels". The decisions and their
reasons are in [the plan](README.md), sections 5, 6 and 11.

## Who we defend against

Somebody who can read, change, drop, copy, reorder and insert everything between
the page and the server, after HTTPS has ended, and who has the public key. They
may have accounts of their own.

Outside it, and documented: whoever can change the page's JavaScript; whoever
has the user's session; traffic analysis by size and time; and a stolen private
key, which opens what was recorded before (there is no forward secrecy against
the server's key).

## Questions

1. Are the framing and the associated data sound? Can a message be cut, joined,
   reordered, or read as another kind (value, request, reply, hello)?
2. Is it safe to derive both suites' keys from one secret as we do, and to let
   the sender choose the suite? Can somebody on the way force the weaker one?
3. Is the reply's key bound tightly enough to its request? Every copy of a
   request has the same export, and the reply's nonce is the server's.
4. Is it safe for the reply's reader to try both values of the last-record byte?
5. Is the channel's handshake sound? The server's first frame is the only proof
   that it holds the key, and a copied hello must be worth nothing.
   The client's opener takes two options (#1299): `address`, a path and query
   sealed in place of the URL's own, for a client that reaches the server by
   another route than the one the server was told; and `socket`, which makes
   the `WebSocket` underneath (for a CLI's headers). Can either let anybody but
   the honest client choose what is sealed, or weaken the route check?
6. Can a nonce ever repeat under one key, also after a failure, a reconnect or a
   second reader?
7. Does an error, a close code, a log line or a difference in time tell why
   something did not open?
8. The refusals of the server are plain, and marked as such to the app. Can an
   attacker use one to make the app believe something false?
9. Does the README promise anything that is not true?

## What was already done

- Both sides are tested against RFC 9180's vector for X25519, the receiving side
  and the key schedule against the hybrid draft's, and everything against
  `@hpke/core` as another implementation.
- Tampering tests for each part, each shown to fail when the check is removed.
- A marker value is looked for on the wire, in logs and in errors, in production
  mode.
- Reviews of each part by AI agents that had not written it. They found mistakes
  in the protocol around the cryptography, and in what decides that something is
  encrypted, all fixed. The plan has the reasons beside each decision.
  **No person outside the project has looked at it**, which is why this brief
  exists.

## Running it

```sh
bun install --frozen-lockfile
cd packages/encryption && bun run test
cd ../../examples/encryption && bun run-all.ts
bun ../../playground/index.ts   # then /playground/encryption
```

The evidence behind the design is in [`evidence/`](evidence/README.md).

## What we would like back

A list of findings with their severity, the attack, and the file and line; and a
sentence on whether the preview label can go. Please send anything
that could be used against an application **privately**, through
"Report a vulnerability" on the repository's Security tab, and not as an issue.
