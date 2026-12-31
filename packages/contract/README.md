# @bunnery/contract

> Formerly `@kingsleyweb/bun-contract` (3.x and earlier).

The guides, a quick start and the reference are on
[the documentation site](https://bunnery.kingsleyweb.net/contract/).

The transport-agnostic **contract core** of the bun-\* packages, on its own:
no dependency, no Bun or Node API, safe in a browser bundle.

A transport declares the **parts** its messages carry on each **side**
(and, when a side carries several kinds of message, its **key**). A
**contract** maps parts to [Standard Schemas](https://standardschema.dev)
(zod, valibot, arktype, yup, or your own), and **guards** check messages
against it: a **receiver** parses what a side gets, a **sender** checks what
it sends.

[`@bunnery/common`](https://github.com/bunnery/bunnery/tree/develop/packages/common#readme)
depends on this package and re-exports it, unchanged, as
`@bunnery/common/contract`: its `validate()`, `defineChannel()`,
documents and route listing are built on it. A server keeps importing from
@bunnery/common. This package is for the other end, a browser or any client that
wants the server's own checks without @bunnery/common's dependencies.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Guard options](#guard-options)
- [Logging](#logging)
- [What it exports](#what-it-exports)
- [Browser safety and tree-shaking](#browser-safety-and-tree-shaking)

## Requirements

- **Bun 1.4.2 or later** (`engines.bun: ">=1.4.2"`), or any browser bundler.
- **`@types/bun` 1.4.2 or later** and **TypeScript** 5.9 or 6: optional
  peers, for type-checking only. The declarations need no environment's
  types: they check under `lib: ["dom"]` alone.
- **No dependency**: installing it installs nothing else.

## Installation

```bash
bun add @bunnery/contract
```

## Usage

```ts
import { ContractError, createReceiver, createSender, defineTransport } from "@bunnery/contract";
import { z } from "zod";

const jobs = defineTransport({
  name: "jobs",
  inbound: { parts: ["data"] },
  outbound: { parts: ["result"] },
});

const sendMail = jobs.contract({
  inbound: { data: z.object({ to: z.email(), at: z.coerce.date() }) },
  outbound: { result: z.object({ id: z.string() }) },
});

const receive = createReceiver(sendMail, "inbound");
const message = await receive({ data: { to: "a@example.com", at: "2026-11-02" } });
// message.data.at is a Date; a failing message is a ContractError, never a throw.

const send = createSender(sendMail, "outbound");
await send({ result: { id: "m1" } }); // the very message, checked
```

A **receiver** parses, so what it hands on carries each part's output (the
`z.coerce.date()` above arrives as a `Date`). A **sender** checks and
resolves to the very message it was given, which is what goes on the wire.
Either guard resolves to a `ContractError` (with `issues` and `context`) on a
mismatch under the default `"error"` policy; it never throws one. A guard
answers synchronously at run time when every schema it runs does (zod,
valibot, arktype), but its type is always "the result, or a Promise of it":
Standard Schema types every schema's `validate` as possibly async, so the
type cannot tell which ones are. In TypeScript, either `await` the call, or,
where every schema is synchronous, call `guard.sync(message)`, which is
typed without the Promise:

```ts
const parsed = receive.sync({ data: { to: "a@example.com", at: "2026-11-02" } });
if (!(parsed instanceof ContractError)) console.log(parsed.data.at.getFullYear()); // a Date, no await
```

`guard.sync` throws a `TypeError` if a schema answers with a Promise (yup,
an async refinement), since it then has no result to return. A side with
no schema, or a guard under `"off"`, is the identity (`guard.checks` is
`false`).

Each issue is `{ target, path, message }`, with `key` and `mediaType` when
the part is keyed, and the rule that failed when it is known: `keyword`, a
JSON Schema validation keyword (`maxLength`, `minimum`, `format`,
`required`, …), and `params`, that rule's values from the schema
(`{ limit: 64 }`), never from the message. They are read from zod 4's,
valibot 1's and arktype 2's own issues, or from an issue that names them
itself, so a client can word an issue in its own language without parsing
the English `message`:

```ts
const refused = await receive({ data: { to: "not an address", at: "2026-11-02" } });
if (refused instanceof ContractError) console.log(refused.issues[0]);
// { target: "data", path: "to", message: "Invalid email address",
//   keyword: "format", params: { format: "email" } }
```

@bunnery/common's
[Issues in another language](https://github.com/bunnery/bunnery/tree/develop/packages/common#issues-in-another-language-keyword-and-params)
lists every keyword and its params.

The full guide (policies, `onIssues`, keyed sides, `describeContract`,
`mergeContracts`, carrying a contract on a middleware, channels) is
@bunnery/common's
[Contracts](https://github.com/bunnery/bunnery/tree/develop/packages/common#contracts)
section: every name there is this package's, under either import path. Its
[Writing a transport](https://github.com/bunnery/bunnery/tree/develop/packages/common#writing-a-transport)
shows a complete transport (UDP request and reply) built on the four calls
above.

A channel's declaration may say **`encrypted: true`**: every message is then
encrypted, both ways, with
[`@bunnery/encryption`](https://github.com/bunnery/bunnery/blob/develop/packages/encryption/README.md#encrypted-websocket-channels).
The declaration is shared with the browser, so it never holds a key: a
`decryptor` or an `encryptor` in it is a `TypeError`, and so is a `fallback`,
which would be plain text.

## Guard options

`createReceiver(contract, side, options?)` and
`createSender(contract, side, options?)` take the same `GuardOptions`:

| Option | Default | What it does |
|---|---|---|
| `policy` | `"error"` | `"error"` resolves a mismatch to a `ContractError`; `"warn"` logs one line per failing message (no values) and hands the raw message on; `"off"` checks nothing. A receiver under `"warn"` or `"off"` is typed to hand on `unknown`. |
| `logger` | the console | Where `"warn"`'s lines and an `onIssues` failure go: a `ContractLoggerLike` ([Logging](#logging)). |
| `onIssues` | unset | `(issues, context) => void`, called once per failing message under `"warn"` and `"error"` (a telemetry hook). If it throws, the error is logged and the guard answers as if it had not; a thrown value that is not an `Error` is logged wrapped in one (`readError`), the value as its `cause`. |
| `undeclaredKey` | `"report"` | On a keyed side, a key the contract does not declare is an issue (`"report"`) or passed through unchecked (`"allow"`). |
| `redactPaths` | `false` | Replace every issue's `path` with `""`, for schemas keyed by user data. |
| `messages` | unset | `"generic"` replaces every issue message with `Invalid value` (plus the vendor's issue code when it has one). By default only messages that quote a received value are withheld. |
| `stripProtoKeys` | `"nest"` | Which prototype-pollution keys a receiver deletes, in place, before its schemas run: `"nest"` removes every own `__proto__`, `prototype` and `constructor` key, recursively; `"minimal"` only own `__proto__` keys and own `constructor` keys whose value is an object with an own `prototype`. A sender never strips. Any other value throws a `TypeError` when the guard is built. |

A side declaring a key with variants (@bunnery/common's HTTP `variants()`) is
not checked by these guards yet: building one throws a `TypeError`.

Building a guard, and `describeContract`, read the contract's declaration
the way `contract()` checks it, so a contract assembled by hand whose
declaration is not one (a part that is neither a Standard Schema, a media
map nor `null`, a keyed side that is not an object of message shapes)
throws a `TypeError` naming the side and the part, rather than failing
later on a message.

## Logging

A guard under the `"warn"` policy writes one warning per failing message
(no values), a guard whose `onIssues` hook throws writes one error, and
`mergeContracts` warns about a refined part. The `logger` option takes a
`ContractLoggerLike`:

- a **`ContractLogger`**: an object with `warn(message, fields)` and
  `error(message, fields)`, such as the console or @bunnery/common's `Logger`;
- a **`ContractLogSink`**: a function taking each record
  (`{ level, message, error?, fields, bindings, time }`, a subset of
  @bunnery/common's `LogEvent`).

A record's fields are always the `transport` and the `side`, plus what one
kind of record adds: a guard warning's `issues` (target, path and message,
never a value) and, on a keyed side, its `key`; a failing `onIssues` hook's
`error`, always an `Error`; a merge warning's `key`, `part` and layers
(`wire` and `refinedBy`, or `validator` and `documented`).

With no logger the records go to the console. Objects are called message
first, so a logger that takes its fields first (pino, bunyan) needs an
adapter, such as @bunnery/common's `fromPino`.

**With @bunnery/common loaded**, its contract entry installs @bunnery/common's
`resolveLogger` as the resolution: the option then takes every `LoggerLike`
@bunnery/common does (pino, bunyan, winston, consola, log4js, tslog, NestJS and
console-like loggers, each called its own way), and the default is
@bunnery/common's console logger, exactly as before the core moved here. Every
@bunnery/common `LoggerLike` is a `ContractLoggerLike`, so the types accept the
same loggers either way.

## What it exports

From `@bunnery/contract` (and `/lib`):

| Kind | Names |
|---|---|
| Transports and contracts | `defineTransport`, `attachContract`, `getContract`, `forwardContract`, `CONTRACT`. `getContract` checks what it reads: a value under `CONTRACT` (or its metadata) that is not a contract reads as `undefined`, and `forwardContract` forwards nothing for it |
| Guards | `createReceiver`, `createSender`, `ContractError`, `validateStandard` |
| Reading contracts | `describeContract`, `mergeContracts`, `documented`, `recordOf` |
| Channels | `channelContract`, `channelErrorFrame`, `wsTransport` |
| Errors | `ConfigError`: an option is missing, malformed or contradictory (`message`, and `details`, the offending values). @bunnery/common re-exports the same class from its root and `lib/errors`, so `instanceof` holds across both; @bunnery/ui's browser helpers throw it without loading @bunnery/common. `readError(value)`: whatever a `catch` caught, as an `Error`: an `Error` as it is, anything else wrapped in a new one whose `cause` is the value |
| JSON | `JsonValue`, `JsonObject`, `JsonPrimitive`: what `JSON.parse` can produce. `parseJson(text, reviver?)`: `JSON.parse` typed to answer a `JsonValue` instead of `any`, at the same cost (it calls `JSON.parse` and nothing else); `JsonReviver`, its reviver, which answers JSON. @bunnery/common re-exports all five |
| Types | `Contract`, `ContractDef`, `GuardOptions`, `Guard`, `Policy`, `Received`, `Sent`, `WireInput`, `ValidationIssue`, `IssueContext`, `ContractEntry`, `ContractDescription`, the `Channel*` types and the rest of the model |
| Logging types | `ContractLogger`, `ContractLoggerLike`, `ContractLogSink`, `ContractLogEvent` |
| Standard Schema | `StandardSchemaV1`, `StandardTypedV1`, `StandardJSONSchemaV1` (vendored, types only) |

Every module is also reachable by deep import,
`@bunnery/contract/lib/<module>` (`guard`, `model`, `http`, `sse`,
`channel`, `logger`, `errors`, `standardSchema`, …), for the internal helpers the root
does not export; @bunnery/common's `lib/contract/<module>` paths re-export the
same modules.

## Browser safety and tree-shaking

- **No server API.** Nothing in the package imports a `node:` or `bun:`
  module, reads `process.env` or touches `Bun.*`, `Buffer` or `require`, and
  it imports no other package (the Standard Schema types are vendored). Its
  declarations load no Node or Bun types either, so they check under
  `lib: ["dom"]`.
- **ESM, named exports, no side effects.** `package.json` declares
  `"sideEffects": false`, so a bundler keeps only the exports you import.
- **TypeScript source.** The runtime entry is the package's `.ts` source
  (`lib/`), with built declarations in `dts/` for the type checker. Bun runs
  it directly; for a browser, bundle it with a bundler that compiles
  TypeScript from `node_modules`, such as `Bun.build` or esbuild.

The contract symbols are `Symbol.for(…)` keys, so two copies of the package
in one process (or this package and an older @bunnery/common) agree on them.
