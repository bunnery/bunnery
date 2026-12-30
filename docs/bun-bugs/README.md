# Bun bugs bunnery works around

Each entry is Bun behaviour that differs from a standard or from what
bunnery needs, with a minimal reproduction that uses no bunnery code. A
reproduction exits **1 while the behaviour is present and 0 once it is
fixed**, so re-running them after a Bun upgrade (`bun docs/bun-bugs/<file>.ts`)
says which workaround can go. Each report names the code that works around
it and the test that guards it.

| Report | Bun | Fixed in | Upstream | Worked around in |
|---|---|---|---|---|
| [`bun --hot` misses an atomic save of an entry file outside the working directory](./hot-misses-rename-outside-cwd.md) | 1.4.4-canary.1 | not yet | [#47787](https://github.com/oven-sh/bun/issues/47787) | @bunnery/common's `hotChild.ts` test helper and README |
| [A served HEAD response loses the implicit `Content-Type` its GET gets](./head-response-loses-implicit-content-type.md) | 1.4.2 | 1.5.0 | [#46337](https://github.com/oven-sh/bun/issues/46337) | `BunResponse` `#respondToHead`, and a typed `Blob` sent with `res.send()` |
| [A served `new Response("")` has no `Content-Type`, while a non-empty string gets one](./empty-string-response-no-content-type.md) | 1.4.3, 1.4.6-canary.1 | not yet | [#50326](https://github.com/oven-sh/bun/issues/50326) | `BunResponse` `#respondWithText` |
| [`new Response(string).headers` has no `Content-Type`](./response-headers-miss-body-content-type.md) | 1.4.2 | not yet | not filed | `toFetchResponse` (socket-free `fetch()`) |
| [`console.log` / `Bun.inspect` print an object's non-enumerable properties](./inspect-shows-non-enumerable-properties.md) | 1.4.2 | 1.5.0 | not filed | `defineHidden` (`err.req`), partially: Errors only |
| [`JSON.stringify` on a deeply nested array takes 0.8–1.5 s past ~30,000 levels](./json-stringify-deep-nesting-slow.md) | 1.4.3, 1.4.4-canary.1 | not yet | [#45791](https://github.com/oven-sh/bun/issues/45791) | @bunnery/nest's WebSocket serialisation tests' deadlines |
| [`idleTimeout` from 1 to 4 cuts an actively streaming response at 4 s](./idle-timeout-cuts-active-stream.md) | 1.4.2, 1.4.3, 1.4.4-canary.1 | 1.5.0 | [#46211](https://github.com/oven-sh/bun/issues/46211) | documented only: @bunnery/common's README and `server` option JSDoc |
| [`Bun.gunzipSync` decodes only a gzip payload's first member, and ignores what follows](./gunzip-sync-reads-first-member-only.md) | 1.4.2, 1.4.3, 1.4.4-canary.1 | not yet | [#47341](https://github.com/oven-sh/bun/issues/47341) | @bunnery/cache's `decodeNative` (`lib/core/decompress.ts`) |
| [`Bun.zstdDecompressSync` ignores a declared `Frame_Content_Size` above 16 MiB, and allocates the whole content before failing](./zstd-declared-size-over-16mib.md) | 1.4.2, 1.4.3, 1.4.4-canary.1 | 1.5.0 | [#48215](https://github.com/oven-sh/bun/issues/48215) (no-size case: [#28162](https://github.com/oven-sh/bun/issues/28162)) | @bunnery/cache's `nativeBound` and `NATIVE_LIMIT` (`lib/core/decompress.ts`) |
| [A `Blob` appended to `FormData` without a name is sent as `filename=""`](./formdata-blob-empty-filename.md) | 1.4.4-canary.1 | not yet | [#35439](https://github.com/oven-sh/bun/issues/35439) (not ours) | @bunnery/client's `asFile` (`lib/bodies.ts`) |
| [A `node:net` write after the peer closed emits no `'error'`, so the `mongodb` driver can hang](./node-net-write-after-peer-close-no-error.md) | 1.4.4-canary.1 | not yet | [#47834](https://github.com/oven-sh/bun/issues/47834) | documented only: @bunnery/jobs' README, "High availability" (MongoDB's `timeoutMS`) |
| [`Bun.semver.satisfies` answers `true` for a string that is not a range](./semver-satisfies-non-range.md) | 1.4.4-canary.1 | not yet | [#47908](https://github.com/oven-sh/bun/issues/47908) | `scripts/publish.ts`'s tag and version checks |
| [`experimentalDecorators` and `emitDecoratorMetadata` are read from the working directory's tsconfig, not the file's](./decorator-options-read-from-cwd-tsconfig.md) | 1.4.3-canary.1, 1.4.4-canary.1 | not yet | [#28605](https://github.com/oven-sh/bun/issues/28605) (same root cause; our case [commented](https://github.com/oven-sh/bun/issues/28605#issuecomment-6091707278)) | @bunnery/nest's decorators applied by call; `lib/jobs/bootCheck.ts` |
| [`Bun.serve` accepts a request with two `Host` header lines](./duplicate-host-accepted.md) | 1.4.2 to 1.4.5-canary.1 | 1.5.0 | [#44232](https://github.com/oven-sh/bun/issues/44232) | @bunnery/security's L6 `shape.host` |
| [`bun install` resolves a `file:` dependency's devDependencies, so `catalog:` and `workspace:` there fail outside the workspace](./file-dependency-resolves-dev-dependencies.md) | 1.4.4-canary.1 | not yet | [#22879](https://github.com/oven-sh/bun/issues/22879) (feature request; our case [commented](https://github.com/oven-sh/bun/issues/22879#issuecomment-6712639232)) | documented only: CLAUDE.md, the compute-provider template (frozen installs) |
| [CommonJS packages imported from an ES module are evaluated out of order](./cjs-imports-evaluated-out-of-order.md) | 1.4.3, 1.4.5-canary.1 | 1.5.0 | [#49614](https://github.com/oven-sh/bun/issues/49614) | `examples/nest/07-validation/standard-validation.ts`; @bunnery/nest's gateway validation tests |
| [`Request#credentials` always reads `"include"`, ignoring the init and the `same-origin` default](./request-credentials-ignored.md) | 1.2.2 to 1.4.5-canary.1 | not yet | [#49880](https://github.com/oven-sh/bun/issues/49880) (first reported as [#17052](https://github.com/oven-sh/bun/issues/17052)) | @bunnery/auth's `./client` credentials test |
| [`Bun.WebView#resize()` rejects on a Chrome view that has not navigated](./webview-resize-before-navigate.md) | 1.4.5-canary.1 | not yet | [#49900](https://github.com/oven-sh/bun/issues/49900) | @bunnery/ui's responsive e2e (`responsive.e2e.test.ts`) and the security layout e2e (`screens.e2e.test.ts`) |
| [On a pipe, `process.stdout` reports nothing pending while a write is, so `process.exit()` cuts the output off](./stdout-pipe-pending-write-unseen.md) | 1.4.5-canary.1 | not yet | [#46187](https://github.com/oven-sh/bun/issues/46187) (`child.stdin`; our case [commented](https://github.com/oven-sh/bun/issues/46187#issuecomment-7500086855)) | @bunnery/client's `bun-client` bin (`lib/codegen/cli.ts`) |
| [`bun build` leaves `import.meta.require()` with a constant path unbundled, so a `--compile` executable cannot find the file](./import-meta-require-not-bundled.md) | 1.4.6-canary.1 | not yet | [#50327](https://github.com/oven-sh/bun/issues/50327) | @bunnery/jobs' `packageVersion()` (`lib/api/spec/openapi.ts`, `asyncapi.ts`) |
| [A `Response` rebuilt from a string-backed one's body, or one whose `body` was read, is served as `application/octet-stream`](./rebuilt-response-loses-body-type.md) | 1.4.2 to 1.4.5 | 1.5.0 | not filed (fixed) | `BunResponse`'s `clonedPassThrough` (`res.send(response)`) |
| [A served `ReadableStream`'s `cancel()` gets no reason when the client leaves](./stream-cancel-no-reason.md) | 1.4.2 | 1.4.3 | [#17175](https://github.com/oven-sh/bun/issues/17175) (closed) | `BunResponse`'s streamed body `cancel` |
| [A `Response` made of an async iterable is read without end once its `body` is read from JavaScript](./async-iterable-body-no-backpressure.md) | 1.4.2 (fixed in 1.4.3) | 1.4.3 | [#41757](https://github.com/oven-sh/bun/pull/41757) (the fix) | `iterableBodyStream` (`packages/common/lib/iterableBody.ts`), for `res.send()` and Nest's replies |
| [A JavaScript array passed to `sql.unsafe()` reaches Postgres as bare comma-separated text](./sql-unsafe-array-parameter-bare-csv.md) | 1.4.2 (not 1.5.0-canary.1) | 1.4.4 | [#39878](https://github.com/oven-sh/bun/issues/39878) (closed, duplicate of [#29551](https://github.com/oven-sh/bun/issues/29551)) | @bunnery/cache's `pgTextArray` (`lib/drivers/pg-array.ts`) |
| [Bun's Postgres client keeps a statement's plan after a schema change alters its rows](./postgres-stale-plan-after-ddl.md) | 1.4.2, 1.4.3 | 1.4.4 | [#29484](https://github.com/oven-sh/bun/issues/29484) (closed) | @bunnery/jobs' `SqlDriver#renewClient` (`lib/drivers/sql/sql-driver.ts`), @bunnery/security's SQL store `syncSchema` (`lib/store/sql.ts`) |
| [`new SQL({ adapter: "sqlite", url })` ignores the URL and opens `:memory:`](./sqlite-adapter-ignores-url.md) | 1.4.2 (not 1.5.0-canary.1) | 1.4.4 | [#38427](https://github.com/oven-sh/bun/pull/38427) (closed) | @bunnery/sql's `sqlClientOptions` (`lib/connection/connection.ts`) |
| [Bun's WebSocket client ignores `tls.serverName` and checks the URL's host](./websocket-ignores-tls-server-name.md) | 1.4.2, 1.4.3 | 1.4.4 | not filed (fixed before it was found) | @bunnery/jobs' `wss:` binding refuses `serverName` below 1.4.4 (`wssServerNameProblem`, `lib/providers/ws/facet.ts`) |
| [`Bun.SQL` on SQLite reports `count: 0` for an `INSERT … SELECT` that wrote rows](./sqlite-insert-select-count-zero.md) | 1.4.2 (not 1.5.0-canary.1) | 1.4.4 | [#30811](https://github.com/oven-sh/bun/issues/30811) (closed) | @bunnery/security's `rollup` (`lib/store/sql.ts`), @bunnery/jobs' `#insertLogLine` (`lib/drivers/sql/sql-driver.ts`) |
| [`server.reload({ tls })` keeps the old TLS settings, silently](./serve-reload-keeps-tls.md) | 1.4.2, 1.5.0 | not yet | [#43815](https://github.com/oven-sh/bun/issues/43815) (our case commented) | @bunnery/common's `rotateListener()` (`lib/mtls/rotate.ts`) |
| [A per-`serverName` `requestCert` is skipped when the client sends no SNI](./per-sni-request-cert-skipped.md) | 1.5.0 | not yet | [#37196](https://github.com/oven-sh/bun/issues/37196) | @bunnery/common's `mtls()` and `checkMtlsTls()` refuse per-name mTLS (`lib/mtls/tls.ts`) |
| [`node:https` does not report a verified client certificate](./node-https-peer-certificate-empty.md) | 1.4.2 to 1.4.5 | 1.5.0 | [#37251](https://github.com/oven-sh/bun/issues/37251), [#16834](https://github.com/oven-sh/bun/issues/16834) (both closed) | @bunnery/common's `serveMtls()` refuses an older Bun (`lib/mtls/front.ts`) |
| [`RedisClient#eval`/`evalsha` declare their arguments as `string \| number`, though a `Uint8Array` is sent as its bytes](./redis-eval-args-declared-string-number.md) | `bun-types` 1.4.2 to 1.4.5 | `bun-types` 1.5.0 | [#49499](https://github.com/oven-sh/bun/pull/49499) (the fix) | @bunnery/cache's `scriptArguments` (`lib/drivers/redis.ts`) |
| [`Bun.SQL` on SQLite runs other queries inside an open `sql.begin()` transaction (by design)](./sqlite-begin-shares-transaction.md) | 1.4.3, 1.4.5, 1.5.0 | will not change: intended | [#51452](https://github.com/oven-sh/bun/issues/51452) (closed, documented behaviour) | @bunnery/sql's SQLite lock (`lib/connection/sqlite-lock.ts`) |
| [A browser build refuses `import process from "node:process"`](./browser-process-default-import.md) | 1.4.2, 1.5.0 | not yet | [#51904](https://github.com/oven-sh/bun/issues/51904) | @bunnery/ui's security bundle-safety negative control (`external: ["node:process"]`) |

**On stable 1.5.0+9749a871a** (2026-12-19), the twelve reproductions marked
in the "Fixed in" column exit 0, and each exits 1 on the release before the
one named (1.4.3 for the 1.4.4 fixes, 1.4.5 for the 1.5.0 ones; the
async-iterable one was already 0 on 1.4.3). The other seventeen still exit
1, one of them by design (SQLite's `sql.begin()`). Two added on 2026-12-27, from a run of
@bunnery/common's suite on 1.4.2, exit 0 on 1.5.0 as well: the rebuilt
`Response`'s lost type (1 on 1.4.5) and the stream cancel with no reason
(1 on 1.4.2, 0 from 1.4.3). Development needs Bun 1.5.0, so the workarounds in tests and examples
are gone. The ones in shipped code stay until the packages' `engines.bun`
(1.4.2) reaches the release that fixed them, and @bunnery/security's duplicate
`Host` check and @bunnery/cache's zstd size limit stay even then, as
defences (the user's decisions, 2026-12-19).

The `RedisClient#eval` declarations are the one row about `bun-types`
rather than the runtime: its reproduction reads the `bun-types` beside it,
so in this repository (the catalog's 1.4.3) it exits 1 on any Bun, and 0
against `bun-types` 1.5.0.

Two other changes, first seen in the 1.4.6 canary and shipped in 1.5.0, are fixes, not bugs, and changed what our
tests and pages saw: a HEAD answer with no body no longer gets
`Content-Length: 0` ([#49300](https://github.com/oven-sh/bun/issues/49300)),
and a streamed response's headers go out when the handler returns, not with
its first chunk ([#48449](https://github.com/oven-sh/bun/issues/48449)). Its
DEFLATE encoder is new too ([#49187](https://github.com/oven-sh/bun/pull/49187)), so gzip output sizes differ
from 1.4.3's.

Found earlier, while planning native routes, and filed upstream; their
reproductions live with that plan's evidence
([`docs/plans/bun-native-routes/evidence/bun-repros/`](../plans/bun-native-routes/evidence/bun-repros/),
discussed in [§14 of the plan](../plans/bun-native-routes/README.md#14-bun-behaviour-worth-reporting-upstream)):

| Report | Bun | Upstream |
|---|---|---|
| `routes` matches the raw request target while `req.url` is normalised | 1.4.3-canary.1 | [oven-sh/bun#44176](https://github.com/oven-sh/bun/issues/44176) |
| `routes` build time is quadratic, lookup linear, in sibling count | 1.4.3-canary.1 | [oven-sh/bun#44177](https://github.com/oven-sh/bun/issues/44177) |
| `/mid/:a-:b` is accepted and reports `{ b: "1-2" }` | 1.4.3-canary.1 | [comment on oven-sh/bun#41363](https://github.com/oven-sh/bun/issues/41363#issuecomment-5880415977) |

## Adding one

1. A `<slug>.ts` reproduction: Bun only, prints `Bun.version` and
   `Bun.revision`, prints what it saw, exits 1 while the bug is present.
2. A `<slug>.md` report: the table at the top (Bun version, upstream status,
   reproduction, where it is worked around), what happens, why it is a bug
   (the standard or contract it breaks), and what to remove once it is fixed.
3. A row in the table above.
