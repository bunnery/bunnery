# Guide inventory: @bunnery/cache, @bunnery/sql, @bunnery/encryption and @bunnery/i18n

Evidence for [`guides-extended.md`](../../guides-extended.md). A research
agent read each package's README, its `package.json` exports, its folder in
`examples/` and the site's pages for the package, on develop at `171ba7944`
(2026-12-26), and wrote what follows. Nothing in the repository was changed.

**How to read it.** This is the page specification a writer starts from:
for each proposed page, its address, title, description, use case, files,
whether its "You should see" can be checked, the example it builds on, its
size and its search value. Lengths were counted by script. Where the plan
decides otherwise, the plan wins: the pages it drops as overlaps
(§3.2), the menu groups (§3.3), the order (§5) and any title it changes.
Re-count a title or description after editing it.

---

I checked every proposed title and description with a script:
- every rendered title ("<title> | bunnery", or the bare title when it names @bunnery) is 60 characters or fewer;
- every description is 140–160 characters;
- no title matches any of the 322 existing titles in `meta.tsv`;
- no address matches an existing one.

The "(n)" after each description is its character count. Every migration and test page sits under `how-to/`, as the brief asks, and the menu group tells them apart.

---

# 1. @bunnery/cache

## 1.1 What it does

@bunnery/cache is one typed cache API for Bun. It covers:
- TTLs, tags, counters and HyperLogLog distinct counts;
- `getOrSet` and `wrap` with a single-flight, plus an opt-in lock across processes;
- stale-while-revalidate and stale-if-error, refresh-ahead and early expiry;
- codecs, compression (zstd, gzip, Brotli, DEFLATE) and a decompression cap;
- AES-256-GCM encryption at rest, with key rings, key rotation, KMS key functions, ciphers of your own and hashed names;
- typed and validated reads;
- events, statistics, a failure policy and a circuit breaker;
- an L1 memory tier with an invalidation bus, and `redundant()` failover;
- twelve drivers (memory, file, SQLite, Postgres, MySQL, MariaDB, Redis with Upstash, MongoDB, S3, Azure Blob, Cloudflare KV, Cloudflare D1) and a conformance kit.

Its integrations are HTTP response caching, idempotency keys, a Keyv store, a throttle store and a live-invalidation bus.

| Export | Purpose |
|---|---|
| `.` | `createCache`, every driver, `redundant`, `fromSimpleDriver`, `redisBus`, `pgBus`, `cacheBusOf`, the errors and the types |
| `./http` | `cacheResponse`, `coalesceRequests`, `addCacheTags`, `idempotency` |
| `./keyv` | `toKeyvStore`, a store for Keyv, cache-manager and @nestjs/cache-manager |
| `./throttle` | `cacheThrottleStore`, a shared store for @bunnery/common's `throttle()` |
| `./live` | `cacheLiveBus`, which carries @bunnery/common's live invalidation between processes |
| `./encryption` | `sealField`, `openField`, `fieldKeyRing`, `fieldKeyId`: one value sealed outside a cache |
| `./testing` | the driver and cipher conformance kits, `faulty`, `fakeClock` |
| `./cloudflare-worker` | the Worker you deploy for the KV and D1 drivers |

## 1.2 Existing pages (guides)

| Address | Use case it covers | Flags |
|---|---|---|
| quick-start | Cache a slow function on memory | — |
| get-and-set | get/set/delete, `wrap`, typed keys, namespaces | **Several use cases.** Move typed keys and `validate` to `typed-caches`, and namespaces and versions to `versions`. Description 130 is under 140 |
| expiry | TTL, no expiry, jitter | Description 136 is under 140 |
| stampedes | Single-flight, stale while loading, `lock: true` | Covers three cases. Keep the single-flight and the lock here, and give stale-while-revalidate its own page (a high-value search) |
| tags | Tag and invalidate; soft purge in one paragraph | Point the soft purge at the new `soft-purge` page |
| storage | Choosing a driver; SQLite run; "when the store is down" | **Vague title** ("Choose where a Bun cache lives"). Try "Pick a Bun cache store: memory, Redis or SQL". Description 135 is under 140 |
| http-caching | `cacheResponse` on one route, `Cache-Control`, where it goes | — |
| idempotency | `Idempotency-Key` middleware, 409 and 422 | **Weak title.** Nobody searches "retried request run once". Try "Idempotency keys for a Bun API" |
| tiers | L1 over a shared store | — |
| encryption | Seal at rest, rotate a key | — |
| how-to/cache-an-api-response | `getOrSet` around a third-party API | — |
| how-to/cache-database-queries-with-redis | Redis query cache and invalidation | Runs only with Redis |
| how-to/keep-serving-when-a-service-is-down | `staleIfError` when the origin fails | — |
| index | Package page | Description 107 is under 140 |
| mistakes | Errors | — |

Outside the section: `nest/cache` (@Cacheable), `auth/how-to/share-rate-limits`, `security/shared-state`, and a one-line mention in `common/rate-limits`.

## 1.3 Examples no page covers

- **01-core:**
  - `compression.ts`
  - `hiding-names.ts`
  - `sealed-fields.ts`, mentioned only in passing on `encryption/how-to/keep-a-value-encrypted`
  - `encryption.ts`: no page covers its KMS key function, `aad`, tampered entries, `acceptUnencrypted` or the user cipher
- **02-loading:**
  - `getorset.ts`, for negative caching only
  - `soft-purge.ts`
- **03-typed:** `validated.ts` (runtime `validate`)
- **04-drivers:** `azure.ts`, `azure-auth.ts`, `cloudflare-kv.ts`, `cloudflare-d1.ts`, `file.ts`, `mongodb.ts`, `postgres-schema.ts`, `s3.ts`, `sql.ts` (MySQL/MariaDB), and `sqlite.ts` as its own driver page
- **05-http:**
  - `cdn-tags.ts`, `coalesce-requests.ts`, `coalescing.ts`, `compression.ts`, `cookies.ts`, `vary.ts`
  - `idempotency-wiring.ts` (two processes, OpenAPI, beside encryption) and `idempotent-client.ts`
  - `invalidate-in-flight.ts`, `replay-token.ts`
  - `soft-purge.ts`, `stale-if-error.ts`, `stale-while-revalidate.ts`, `streams.ts`
  - `ttl-from-headers.ts` and `ttl-headers-or-cache.ts`
- **06-tiers:** `separate-bus.ts`, `staleness.ts`, `two-processes.ts`
- **07-keyv:** `store.ts`
- **08-redundant:** `failover.ts`, `primary-writes.ts`, `servers.ts`
- **09-throttle:** `basics.ts`, `store-clock.ts`, `two-processes.ts`
- **10-live:** `two-processes.ts` (needs Redis or Postgres)

No example uses `pfAdd`/`pfCount` (distinct counts). `getMany` and `setMany` appear only in the Keyv example.

## 1.4 README use cases no page covers

- **Loading:**
  - refresh-ahead, early expiry, `softTimeout` and `hardTimeout`, `failSafeBackoff`;
  - collective cancellation through `signal`, and `noStore()`;
  - negative caching (`cacheUndefined`, `negativeTtl`) and `required: true`.
- **Data shape:** codecs, which matter because "structured" is read only by Bun and JSON is lossy, and `Jsonify` types. Also compression: algorithms, levels, the probe, a user zstd dictionary, `previous`, `compress: false` against compression oracles, the decompression cap, `maxEntryBytes` and `maxKeyLength`.
- **Counters and sets:** counters with a fixed window, and distinct counts.
- **Namespaces:** `namespace()` views, and `version` bumps in place of a flush.
- **Typed caches:** `createCache<Schema, Tags>` and runtime `validate`.
- **Monitoring:** every event and `stats()`, including `l1` stats and percentiles, and logging through `LoggerLike`.
- **Failure policy:** the 2 s default timeout, circuit, `strict`, and the measured outage behaviour.
- **Encryption:**
  - KMS key functions with `keyRefresh`;
  - migrating a plain cache in four steps (`acceptUnencrypted`);
  - `hashNames` and `describeKey`, user ciphers with the cipher conformance kit, and `sealField`;
  - the wire format, for readers in other languages.
- **Soft purge**, over the core and over HTTP.
- **Tiers:** the bus (`redisBus`, `pgBus`, a separate bus over S3 or file), "a cache skips its own messages", and gaps flushing L1. `cacheBusOf` for library authors, and the stated consistency limits.
- **`redundant()`:** whether it is worth it, write and read modes, rejoining empty, the gap, `secondaryTtl`, counters on the primary.
- **Drivers:** every one except memory, SQLite and Redis lacks a guide. Postgres schemas, `unlogged` tables, MySQL key limits, the MongoDB bus depending on a replica set, S3 conditional writes and lifecycle rules, Azure SAS and Entra ID with Azurite, the Cloudflare Worker deploy and REST pacing, and Upstash's `keyLocking`, `allow-oom` and billing all go unexplained.
- **HTTP:**
  - lifetimes: `ttl: "headers"` and `"headers-or-cache"`, and `cacheControl()` placement;
  - variants: `Vary`, `varyBy` and `ignoreCookies`, plus `Authorization` and cookie rules;
  - coalescing: hit-for-miss, and `coalesceRequests` alone;
  - unsafe-method invalidation and `pages.invalidate`;
  - `honorRequest`;
  - stale serving through `revalidate: app`, `hardTimeout` and stale-if-error on 5xx;
  - streams with `buffer`;
  - CDN surrogate keys (Fastly and Cloudflare), with privacy and purge listeners;
  - compression ahead of the cache.
- **Idempotency:**
  - `scope`, `inFlight.wait` and the unreplayable 409;
  - two processes and lock drivers;
  - placement after `encryptedRoute`;
  - OpenAPI `x-bunnery-idempotency`, the typed client's keys, and Nest `@Idempotent`.
- **Integrations:**
  - Keyv: version pinning, the supply-chain warning, and what Keyv loses;
  - the throttle store: one round trip, GCRA, store clock and process clock, the drivers it refuses;
  - the live bus.
- **Testing:** `fakeClock` and `faulty()`.
- **Migration from cache-manager, Keyv, lru-cache, BentoCache and cacheable.** These are the comparators in `packages/cache/bench/package.json`. The README names Keyv, cache-manager and BentoCache's rule; there is no page for any of them.

## 1.5 Proposed new pages: /cache/

Checked = a "You should see" block `bun run pages` can run with Bun alone.

| Address | Title | Meta description (count) | Use case | Files (examples/docs/cache/<page>/) | Checked | Builds on | Size | Search | Group |
|---|---|---|---|---|---|---|---|---|---|
| stale-while-revalidate | Stale-while-revalidate caching in Bun | Serve a cached value the moment it goes stale and refresh it in the background with @bunnery/cache, plus refresh-ahead, early expiry and loader timeouts. (153) | SWR, refreshAhead, earlyExpiry, failSafeBackoff | `prices.ts` | yes, memory | 02-loading/getorset.ts | M | H | One idea at a time |
| typed-caches | Type and validate cached values in Bun | Give every @bunnery/cache key a value type, then check stored values on read with zod or valibot, so a value of an old shape is a miss instead of a crash. (154) | `createCache<Schema>`, `validate` | `typed.ts`, `validated.ts` | yes | 03-typed/validated.ts | M | M | One idea at a time |
| versions | Change a cached value's shape without a flush | Bump a @bunnery/cache version when a deploy changes what you store, so old entries are never read and age out, and keep caches apart with namespaces. (149) | `version`, `namespace()`, `clear()` scope | `versions.ts` | yes | none | S | L | One idea at a time |
| counters | Count page views and hits with a Bun cache | Keep counters in @bunnery/cache with increment and decrement, shared by every server on Redis or SQL, in a window that starts once and does not slide. (150) | increment/decrement, TTL at creation, refused drivers | `views.ts` | yes | 01-core/basics.ts | S | M | One idea at a time |
| distinct-counts | Count unique visitors with HyperLogLog in Bun | Count distinct visitors, usernames or addresses in at most 12 KB per key with @bunnery/cache's pfAdd and pfCount, on Redis, SQL, SQLite or MongoDB. (147) | pfAdd, pfCount, unions | `unique.ts` | yes, memory | none (new) | S | M | One idea at a time |
| when-the-cache-is-down | Keep a Bun app running when Redis is down | How @bunnery/cache bypasses a cache server that fails or is slow: the timeout, the circuit breaker, strict mode, and the events that tell you an outage began. (158) | failure policy, `timeout`, `circuit`, `strict`, events | `outage.ts` | yes, `faulty()` over memory | none | M | H | One idea at a time |
| compression | Compress cached values with zstd in Bun | Store large cached values smaller with zstd, gzip, Brotli or DEFLATE in @bunnery/cache, skip values that do not shrink, and use a zstd dictionary of your own. (158) | algorithms, levels, `compress:false`, dictionary, cap | `compress.ts` | yes | 01-core/compression.ts | M | M | One idea at a time |
| values | Cache Dates, Maps and bytes in Bun | Choose how @bunnery/cache stores a value: structured clone keeps Dates and Maps, JSON is readable from other languages, and raw keeps bytes as they are. (152) | codecs, `Jsonify`, `maxEntryBytes`, `maxKeyLength` | `codecs.ts` | yes | none | S | L | One idea at a time |
| hide-keys | Hide cache keys and tags from a database dump | Store each @bunnery/cache key, namespace and tag as a keyed hash, so a copy of your Redis or SQL tables shows no emails, URLs or tenant names. (142) | `hashNames`, `describeKey` | `hidden.ts` | yes, memory/file | 01-core/hiding-names.ts | M | L | One idea at a time |
| soft-purge | Mark cached entries stale instead of deleting | Soft-purge tagged entries in @bunnery/cache: visitors keep getting the old value at once while one background refresh replaces it, like a CDN's soft purge. (155) | `softPurge`, `mode:"stale"` | `purge.ts` | yes | 02-loading/soft-purge.ts | M | M | One idea at a time |
| redundant-drivers | Fail over between two cache servers in Bun | Make one @bunnery/cache driver of two stores with redundant(), so a cache survives losing a Redis or Postgres server, and learn when it is worth the extra cost. (160) | redundant(), modes, rejoin empty, gap | `failover.ts` | yes (memory + faulty); servers no | 08-redundant/failover.ts | L | M | One idea at a time |
| how-to/negative-caching | Cache "not found" results in Bun | Stop a missing row from reaching your database on every request: cache the miss with @bunnery/cache's cacheUndefined and negativeTtl, or require a value. (153) | negative caching, `required` | `missing.ts` | yes | 02-loading/getorset.ts | S | M | How to |
| how-to/time-out-a-slow-loader | Time out a slow cache loader in Bun | Answer with the cached value when the work behind it is slow, with softTimeout and hardTimeout, and cancel shared work only once every caller gives up. (151) | softTimeout, hardTimeout, signal | `slow.ts` | yes | none | S | M | How to |
| how-to/read-and-write-many-keys | Read and write many cache keys at once in Bun | Fetch a list of keys in one call with getMany and store a batch with setMany in @bunnery/cache, one round trip to Redis or SQL instead of one per key. (150) | getMany, setMany | `batch.ts` | yes | none | S | M | How to |
| how-to/limit-memory-cache-size | Limit an in-memory cache's size in Bun | Cap a @bunnery/cache memory cache by entries and by bytes, so the least recently used values go first and a busy Bun process never grows without bound. (151) | memoryDriver caps, `evict` event | `capped.ts` | yes | none | S | H | How to |
| how-to/use-sqlite | Use SQLite as a cache in Bun | Keep a @bunnery/cache cache in one SQLite file that survives restarts and is shared by every process on the machine, with no server and nothing to install. (155) | sqliteDriver, WAL, maxEntries, two processes | `sqlite.ts` | yes | 04-drivers/sqlite.ts | M | H | Where to keep it (new) |
| how-to/use-files | Keep a cache in files on disk in Bun | Store a @bunnery/cache cache as files in one folder, shared by every process on the machine, with atomic writes, lock files and a sweeper for expired entries. (158) | fileDriver | `files.ts` | yes | 04-drivers/file.ts | S | M | Where to keep it |
| how-to/use-postgres | Use Postgres as a cache in Bun | Keep a @bunnery/cache cache in Postgres, shared by every server, with unlogged tables, a schema of its own and LISTEN/NOTIFY to keep memory copies in step. (155) | postgresDriver, schema, unlogged, pgBus | `postgres.ts` | no, needs Postgres | 04-drivers/sql.ts, postgres-schema.ts | M | H | Where to keep it |
| how-to/use-mysql | Use MySQL or MariaDB as a cache in Bun | Keep a @bunnery/cache cache in MySQL or MariaDB, shared by every server, with atomic counters, locks and tags, and the entry size limits of each engine. (152) | mysql/mariadb drivers | `mysql.ts` | no | 04-drivers/sql.ts | M | M | Where to keep it |
| how-to/use-mongodb | Use MongoDB as a cache in Bun | Keep a @bunnery/cache cache in a MongoDB database, with TTL indexes, atomic counters, tag invalidation and a change stream that keeps memory copies in step. (156) | mongoDriver, replica-set bus | `mongo.ts` | no | 04-drivers/mongodb.ts | M | M | Where to keep it |
| how-to/use-upstash | Use Upstash Redis as a cache in Bun | Point @bunnery/cache at an Upstash or other managed Redis over rediss://, keep the command count and bill down, and turn on per-key script locking safely. (154) | Upstash: billing, keyLocking, allow-oom | `upstash.ts` | no, a credential | none (README section) | M | H | Where to keep it |
| how-to/use-s3 | Cache in an S3 bucket from Bun | Keep large cached values in an S3 or S3-compatible bucket with @bunnery/cache, with conditional writes for counters and locks, and a lifecycle rule as backstop. (160) | s3Driver, `conditionalWrites`, lifecycle | `s3.ts` | no | 04-drivers/s3.ts | M | M | Where to keep it |
| how-to/use-azure-blob-storage | Cache in Azure Blob Storage from Bun | Keep a @bunnery/cache cache in an Azure blob container, signed with an account key, a SAS or a Microsoft Entra ID token, and try it locally against Azurite. (156) | azureBlobDriver, the three auth methods | `azure.ts` | no | 04-drivers/azure.ts, azure-auth.ts | L | L | Where to keep it |
| how-to/use-cloudflare-kv | Cache in Cloudflare KV from a Bun server | Reach a Workers KV namespace from your Bun server with @bunnery/cache, through the Worker it ships or the REST API, and what KV's eventual consistency means. (157) | KV driver, Worker deploy, REST pacing | `kv.ts`, `worker.ts`, `wrangler.toml` | no (miniflare is possible, but heavy) | 04-drivers/cloudflare-kv.ts | M | M | Where to keep it |
| how-to/use-cloudflare-d1 | Cache in Cloudflare D1 from a Bun server | Keep a @bunnery/cache cache in a Cloudflare D1 database, reached from your Bun server through the Worker it ships, with counters, locks and indexed tags. (153) | D1 driver | `d1.ts` | no | 04-drivers/cloudflare-d1.ts | S | L | Where to keep it |
| how-to/cache-with-cache-control | Cache a route for as long as Cache-Control says | Let each Bun route say how long its answer may be kept with Cache-Control or s-maxage, and fall back to the cache's own lifetime when a route says nothing. (155) | `ttl:"headers"`, `"headers-or-cache"`, `cacheControl()` order | `server.ts`, `try.ts` | yes, `app.fetch` | 05-http/ttl-from-headers.ts, ttl-headers-or-cache.ts | M | H | HTTP (new) |
| how-to/serve-stale-pages | Serve stale pages while a Bun route refreshes | Answer a cached page at once when it goes stale and refresh it in the background, or answer the old page when a handler fails or is slow, with cacheResponse. (157) | HTTP SWR, `revalidate`, stale-if-error, `hardTimeout` | `server.ts`, `try.ts` | yes | 05-http/stale-while-revalidate.ts, stale-if-error.ts | M | M | HTTP |
| how-to/cache-pages-per-language | Cache pages that vary by language or cookie | Keep one cached copy per language, per Accept header or per cookie session with cacheResponse, and ignore analytics cookies that do not change the page. (152) | Vary, varyBy, ignoreCookies (also i18n) | `server.ts`, `try.ts` | yes | 05-http/vary.ts, cookies.ts | M | M | HTTP |
| how-to/collapse-duplicate-requests | Collapse duplicate GET requests in Bun | Run a Bun handler once for a burst of identical GET requests and give every caller the same answer with coalesceRequests, without storing anything afterwards. (158) | coalesceRequests | `server.ts` | yes | 05-http/coalesce-requests.ts | S | M | HTTP |
| how-to/cache-streamed-responses | Cache a streamed response in Bun | Store a streamed answer with cacheResponse while it still reaches the visitor chunk by chunk, up to a size you choose, and see why SSE is never stored. (151) | `streams:{buffer}` | `server.ts` | yes | 05-http/streams.ts | S | L | HTTP |
| how-to/purge-a-cdn-by-tag | Purge Fastly or Cloudflare by cache tag from Bun | Send each cached answer's tags as Surrogate-Key or Cache-Tag, then purge your CDN by the same tags whenever @bunnery/cache invalidates them, once per change. (157) | surrogateKeys, `invalidate` listener | `server.ts`, `purge.ts` | yes for the headers; the purge call is not run | 05-http/cdn-tags.ts | M | H | HTTP |
| how-to/share-idempotency-keys | Share idempotency keys between Bun servers | Make a retried POST run once even when it reaches another server: keep the keys in SQLite, Redis or Postgres, and place the middleware beside encryption. (153) | two processes, lock drivers, OpenAPI | `server.ts`, `try.ts` | yes, SQLite | 05-http/idempotency-wiring.ts | M | M | HTTP |
| how-to/retry-a-post-with-the-same-key | Retry a POST safely with a typed client | Retry a payment whose answer was lost with the same Idempotency-Key from @bunnery/client, and get the first answer back instead of a second charge. (147) | client idempotencyKey + server | `server.ts`, `client.ts` | yes | 05-http/idempotent-client.ts | S | M | With other packages (new) |
| how-to/share-a-rate-limit | Share one rate limit across Bun servers | Keep throttle() counts in Redis, Postgres or SQLite with cacheThrottleStore, so a limit of 100 a minute holds across three servers instead of allowing 300. (155) | cacheThrottleStore, GCRA, store clock | `server.ts`, `try.ts` | yes, SQLite with two processes | 09-throttle/two-processes.ts, basics.ts | M | H | With other packages |
| how-to/send-live-updates-from-every-server | Send live updates from every Bun server | Carry live invalidations between servers over Redis or Postgres with cacheLiveBus, so a page watching one server hears a change made through another. (149) | cacheLiveBus + liveInvalidation | `server.ts` | no, needs Redis or Postgres | 10-live/two-processes.ts | M | M | With other packages |
| how-to/encrypt-an-existing-cache | Turn on encryption for a cache already in use | Seal a @bunnery/cache cache that already holds plain entries in four deploys, without emptying it, with acceptUnencrypted, and turn on hidden names after that. (159) | acceptUnencrypted rollout | `migrate.ts` | yes | 01-core/encryption.ts | S | L | How to |
| how-to/load-keys-from-a-kms | Load cache encryption keys from AWS KMS | Give @bunnery/cache its encryption keys from AWS KMS, Vault or another secret store with a key function, refresh them, and see what happens when it fails. (154) | `keys` function, keyRefresh | `kms.ts` | yes, with a stand-in function | 01-core/encryption.ts | S | M | How to |
| how-to/encrypt-a-database-column | Encrypt a database column with a secret key | Seal one secret, such as an API token in a row, with @bunnery/cache's sealField, bound to its table, row and column so a copied value does not open elsewhere. (158) | sealField/openField, fieldKeyId | `column.ts` | yes, bun:sqlite | 01-core/sealed-fields.ts | M | M | How to |
| how-to/warm-a-cache-on-a-schedule | Refresh a cache on a schedule with Bun jobs | Rebuild an expensive cached report every few minutes with a @bunnery/jobs schedule, so no visitor waits for it, and clear its tags when its data changes. (153) | cache + jobs | `report.ts`, `schedule.ts` | yes, in-process runner (check with the jobs owner) | none; the README has no such recipe, so this combines the two packages | M | M | With other packages |
| how-to/make-a-nestjs-route-idempotent | Make a NestJS route idempotent on Bun | Run a retried POST once in a NestJS app on Bun with @Idempotent and BunIdempotencyInterceptor, after Nest's guards, stored in @bunnery/cache on any driver. (155) | Nest idempotency (could live in /nest/) | `payments.controller.ts`, `app.module.ts`, `main.ts` | yes | none | M | M | With other packages |
| how-to/migrate-from-cache-manager | Migrate from cache-manager to @bunnery/cache | Move a Bun app from cache-manager to @bunnery/cache: wrap becomes getOrSet, refreshThreshold becomes stale-while-revalidate, and each store gets a driver. (154) | migration mapping | `before.ts`, `after.ts` | yes (`bun add cache-manager@7.2.9 keyv@5.6.0`) | none | M | H | Migrate (new) |
| how-to/migrate-from-keyv | Migrate from Keyv to @bunnery/cache | Replace Keyv and its @keyv stores with @bunnery/cache drivers, or keep Keyv's API on top as a store, and gain tags and stale serving that Keyv lacks. (149) | Keyv to drivers, or `toKeyvStore` | `before.ts`, `after.ts`, `keyv-store.ts` | yes (pin keyv 5.6.0) | 07-keyv/store.ts | M | H | Migrate |
| how-to/use-with-nestjs-cache-manager | Use @bunnery/cache with @nestjs/cache-manager | Keep a NestJS app on @nestjs/cache-manager while it stores in @bunnery/cache through toKeyvStore, pin the Keyv version that works, and plan the next step. (154) | `toKeyvStore` in CacheModule | `app.module.ts`, `main.ts` | yes | 07-keyv/store.ts | M | H | Migrate |
| how-to/migrate-from-lru-cache | Replace lru-cache with @bunnery/cache in Bun | Swap lru-cache for @bunnery/cache's memory driver with the same entry and byte caps, turn fetchMethod into getOrSet, and move to Redis later with one line. (155) | lru-cache mapping | `before.ts`, `after.ts` | yes | none | S | H | Migrate |
| how-to/migrate-from-bentocache | Migrate from BentoCache to @bunnery/cache | Move a BentoCache setup to @bunnery/cache: memory and shared tiers, the bus, grace periods as stale-if-error, and factories as getOrSet loaders on any driver. (158) | BentoCache mapping | `before.ts`, `after.ts` | yes (memory) | 06-tiers/l1.ts | M | M | Migrate |
| how-to/migrate-from-cacheable | Migrate from cacheable to @bunnery/cache | Move from cacheable's in-memory and Keyv tiers to @bunnery/cache's L1 over any driver, with tags, locks across servers and stale serving that cacheable lacks. (158) | cacheable mapping | `before.ts`, `after.ts` | yes | none | S | M | Migrate |
| how-to/test-expiry-with-a-fake-clock | Test cache expiry without waiting in Bun | Move @bunnery/cache's clock forward in bun:test with fakeClock, so expiry, stale windows and tag invalidation are tested in milliseconds instead of minutes. (156) | fakeClock, `sweepInterval:0` | `expiry.test.ts` | yes (`bun test`) | none | S | M | Test (new) |
| how-to/test-a-failing-cache | Test your Bun app when the cache server fails | Wrap a @bunnery/cache driver in faulty() to fail, hang or slow chosen operations in a test, and prove your app keeps answering when the cache server goes down. (159) | faulty(), setFaults | `outage.test.ts` | yes | 08-redundant/failover.ts | S | M | Test |

Considered and left out:
- **A guide for a driver of your own:** the reference page already covers it.
- **`cacheBusOf` for library authors** (L), and **user ciphers** (L). Both could be sections of `when-the-cache-is-down` or `hide-keys`.
- **ETag and 304 answers:** they are a sentence in `http-caching`.
- **The format for readers in other languages:** it belongs in reference.

Pages that would no longer need a server:
- `how-to/cache-database-queries-with-redis` could add a SQLite variant.

---

# 2. @bunnery/sql

## 2.1 What it does

@bunnery/sql is the SQL layer that jobs, cache and security share. It is not an ORM. It holds:
- dialects that answer what the engines disagree on;
- table and index definitions rendered to DDL;
- a schema sync that is safe by default (`dryRun`, `alterColumns`, drops only `ix_` names, never a unique index, Postgres `schema`, `quoteIdentifiers`);
- a collation guard;
- opaque keyset cursors;
- connection helpers (`openSqlClient`, `withLockRetry`, MySQL `allowPublicKeyRetrieval`, the guarded SQLite transaction);
- a MongoDB index sync;
- the `configError` seam.

| Export | Purpose |
|---|---|
| `.` | everything below |
| `./dialect` | `dialectFor`, `detectAdapter`, `declaredCollation`; `SqlDialect`, `SqlAdapter` |
| `./schema` | `createSchema`, `renderColumn`, `renderIndex`, `renderIndexColumn`; `SchemaDefinition` |
| `./sync` | `syncSqlSchema`, `resolveSyncOptions`, `readColumns`, `compareColumn`, `collationDrift`, `collationDriftWarning`, `createCollationGuard` |
| `./cursor` | `encodePageCursor`, `decodePageCursor`, `keysetAfter` |
| `./connection` | `openSqlClient`, `sqlClientOptions`, URL helpers, `isTransientLockError`, `isPublicKeyRetrievalRefusal`, `withLockRetry` |
| `./mongo` | `syncMongoIndexes`, `loadMongoClient` |

## 2.2 Existing pages

| Address | Use case | Flags |
|---|---|---|
| quick-start | Define a table, create it on SQLite, upsert, print it for Postgres | **Vague title** ("Create database tables that work on four databases", 60 rendered, at the cap). Try "Define a table once for SQLite, Postgres and MySQL" |
| schema-sync | Add a column to a live database | Description at 160, the edge |
| cursors | Keyset pages in a script | **Weak search title**: people search "keyset pagination". Try "Keyset pagination for SQLite, Postgres and MySQL". It does not show an HTTP API |
| connections | URLs, logs, SQLite transaction, `withLockRetry` | Covers four cases; lock retry deserves its own page |
| how-to/check-the-schema-in-ci | Dry-run gate in CI | — |
| how-to/use-your-own-error-class | `configError` | — |
| index, mistakes | — | `mistakes` lacks the MySQL public-key-retrieval error |

## 2.3 Examples no page covers

- `01-dialects/dialects.ts`: only `upsert` appears on a page.
- `02-schemas/postgres-schema.ts`
- `04-connections/collation.ts`
- `05-mongo/indexes.ts`

## 2.4 README use cases no page covers

- Dialect helpers beyond `upsert`:
  - `insertIgnore` and `insertMany`, and `insertFromJson` on Postgres;
  - the JSON helpers: `jsonIn`, `jsonOut`, `jsonSet*`, and `documentType` versus `jsonType`;
  - `greatest` and `least`, `notifyingInsert`, `analyze` and `estimatedRows`;
  - `transaction` (READ COMMITTED with retries on MySQL).
- `{ existing }` tables.
- `unique: true` indexes and the rule that the sync never drops a unique index.
- `quoteIdentifiers`.
- Postgres `schema` with `qualifiedTable`, and its privilege behaviour.
- Blocking changes and `alterColumns`. SQLite cannot retype a column: its `alterColumnType` is `null`.
- The collation guard on MySQL and MariaDB.
- `withLockRetry` in depth.
- MySQL `allowPublicKeyRetrieval`.
- Keyset pagination in an HTTP API: a bad cursor raises `ConfigError`, which the route turns into a 400.
- The MongoDB index sync and its `retired` list.
- Using it in your own app compared with what jobs, cache and security already do with it.
- "Migrations versus schema sync". There is no idea page on this question.

## 2.5 Proposed new pages: /sql/

| Address | Title | Meta description (count) | Use case | Files | Checked | Builds on | Size | Search | Group |
|---|---|---|---|---|---|---|---|---|---|
| dialects | Write SQL for Postgres, MySQL and SQLite at once | A @bunnery/sql dialect answers what the four engines disagree on: placeholders, column types, upserts, JSON and transactions, so one driver runs on all. (152) | dialectFor, detectAdapter, types, transaction | `dialect.ts` | yes, SQLite | 01-dialects/dialects.ts | M | M | One idea at a time |
| migrations-or-sync | Database migrations or schema sync in Bun | When @bunnery/sql's schema sync can stand in for hand-written migrations, what it never does by itself, and how a deploy keeps a live database in step. (151) | idea: sync versus migrations | `sync.ts` | yes | 02-schemas/create-and-sync.ts | M | H | One idea at a time |
| how-to/upsert-a-row | Upsert a row on Postgres, MySQL and SQLite | Insert a row, or update it when its key exists, with one call to @bunnery/sql's dialect.upsert, which writes ON CONFLICT or ON DUPLICATE KEY as needed. (151) | upsert, upsert parts | `upsert.ts` | yes | 01-dialects/dialects.ts | S | H | How to |
| how-to/insert-many-rows | Bulk insert rows on Postgres, MySQL and SQLite | Insert a batch of rows in one statement with @bunnery/sql's insertMany and insertIgnoreMany, or as one JSON parameter on Postgres, and skip duplicates safely. (158) | insertMany, insertIgnoreMany, insertFromJson | `bulk.ts` | yes | 01-dialects/dialects.ts | S | H | How to |
| how-to/store-json | Store JSON columns on any SQL database in Bun | Keep JSON in a column with @bunnery/sql on Postgres, MySQL, MariaDB and SQLite: jsonType or JSONB, each value encoded once and read back exactly once. (150) | jsonType/documentType, jsonIn/Out | `json.ts` | yes | 01-dialects/dialects.ts | S | M | How to |
| how-to/paginate-an-api | Keyset pagination for a Bun REST API | Return a page of rows and a next cursor from a Bun route with @bunnery/sql, bind the cursor to the filter it was made for, and answer 400 for a forged one. (155) | cursors over HTTP, desc order, filters | `schema.ts`, `server.ts`, `try.ts` | yes, SQLite + `app.fetch` | 03-cursors/keyset.ts | M | H | How to |
| how-to/change-a-column-type | Change a column's type on a live database | Retype a column with @bunnery/sql's sync: see it as a blocking change in the dry run first, then apply it with alterColumns in a maintenance window. (148) | alterColumns, blocking | `retype.ts` | no: SQLite cannot retype (`alterColumnType` is `null`), so this needs Postgres or MySQL | 02-schemas/create-and-sync.ts | M | M | How to |
| how-to/sync-on-start | Sync the database schema when a Bun app starts | Run @bunnery/sql's schema sync as your Bun app starts, apply only the changes that cannot stall it, and log the blocking ones for a planned window instead. (155) | boot-time sync | `start.ts` | yes | 02-schemas/create-and-sync.ts | S | M | How to |
| how-to/add-a-unique-index | Add a unique index with schema sync | Mark an index unique in a @bunnery/sql schema, let the sync create it, find the duplicate rows that stop it, and see why a sync never drops a unique index. (155) | unique indexes | `unique.ts` | yes | none | S | M | How to |
| how-to/quote-column-names | Quote camelCase and reserved SQL column names | Use column names such as emailVerified, user or key on every engine with @bunnery/sql's quoteIdentifiers, in the schema, the sync and your own statements alike. (160) | quoteIdentifiers, `quote` | `quoted.ts` | yes | none | S | M | How to |
| how-to/use-a-postgres-schema | Keep tables in their own Postgres schema | Put an app's tables in a Postgres schema of their own with @bunnery/sql, name them in statements with qualifiedTable, and run as a user who cannot create one. (158) | `schema`, qualifiedTable | `schema.ts` | no, Postgres | 02-schemas/postgres-schema.ts | S | M | How to |
| how-to/fix-mysql-collation | Fix case-insensitive ID columns in MySQL | Find identifier columns in a case-insensitive collation on MySQL or MariaDB with @bunnery/sql, warn once per process, and repair them with the schema sync. (155) | collationDrift, guard | `collation.ts` | no, MySQL | 04-connections/collation.ts | S | M | How to |
| how-to/retry-deadlocks | Retry deadlocks and SQLITE_BUSY in Bun | Run a statement again when the database says only the timing was wrong, with @bunnery/sql's withLockRetry: deadlocks, lock waits and busy SQLite files. (151) | withLockRetry | `retry.ts` | yes (SQLite busy with two connections; confirm it reproduces) | 04-connections/connections.ts | S | H | How to |
| how-to/fix-mysql-public-key-retrieval | Fix MySQL public key retrieval errors in Bun | Why Bun refuses a MySQL 8 login with ERR_MYSQL_PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED when the URL allows it, and how @bunnery/sql passes the option for you. (151) | sqlClientOptions; TLS note | `connect.ts` | no, MySQL | 04-connections/connections.ts | S | H (error search) | When it goes wrong |
| how-to/sync-mongodb-indexes | Keep MongoDB indexes in step with your code | List a collection's indexes in code with @bunnery/sql's syncMongoIndexes, create the missing ones, and drop only those you retire by name, never one by hand. (157) | syncMongoIndexes, retired | `indexes.ts` | no, MongoDB | 05-mongo/indexes.ts | S | M | How to |
| how-to/share-a-database-between-packages | One database for jobs, cache and security | Run @bunnery/jobs, @bunnery/cache and @bunnery/security on one Postgres or SQLite database, each in its own tables, each keeping its schema in step. (148) | jobs + cache + security over one database | `app.ts` | no by default: confirm a single SQLite file works for all three | none | M | M | With other packages (new) |

---

# 3. @bunnery/encryption

## 3.1 What it does

@bunnery/encryption is HPKE public-key encryption from a browser or Bun to a Bun server. It uses X25519, plus ML-KEM-768 where the browser has it. It can encrypt:
- one value (`createEncryptor`/`createDecryptor`), decrypted and validated in one schema with `encrypted()`;
- a value to store;
- whole requests and replies (`encryptedFetch`/`encryptedRoute`), including uploads, downloads and streams;
- typed-client routes;
- WebSocket channels.

Around that it offers:
- refusal of replayed copies;
- path rules behind a proxy and a gradual rollout;
- `onExchange` debugging;
- `publicKeys()` serving, key rings and rotation with `stats()`;
- the `keygen` command.

| Export | Purpose |
|---|---|
| `.` | `createEncryptor`, `encryptedFetch`, the errors (browser-safe) |
| `./client` | `encryptRoutes` middleware for @bunnery/client |
| `./server` | `createDecryptor`, `encrypted`, `generateEncryptionKeys` |
| `./http` | `encryptedRoute`, `markEncrypted`, `publicKeys`, `memoryReplayStore`, `replayStore` |
| bin `bunnery-encryption` | `keygen [--id <id>]` |

## 3.2 Existing pages

| Address | Use case | Flags |
|---|---|---|
| quick-start | Encrypt one card field, `encrypted()` with one field | — |
| how-to/encrypt-a-whole-request | `encryptedFetch` + `encryptedRoute`; also replay, client, Nest, believing replies | **Several use cases.** The client and replay sections should become summaries linking to new pages |
| how-to/encrypt-sign-in | better-auth | — |
| how-to/encrypt-a-channel | channels | Description 138 is under 140 |
| how-to/encrypt-the-consoles | @bunnery/ui consoles | — |
| how-to/debug-encrypted-requests | `onExchange`, `required:false` in development | Description 128 is under 140; the title lacks "Bun" |
| how-to/keep-a-value-encrypted | store a value | — |
| how-to/replace-a-key | rotation | — |
| index, mistakes | — | `mistakes` description 139 is under 140 |

There are no idea pages at all ("One idea at a time" is missing). Outside the section: `nest/encryption`, `nest/how-to/encrypt-a-gateway` and `jobs/how-to/watch-live-events` (its "Encrypt the events" part).

## 3.3 Examples no page covers

- **01-values:** `schema.ts` (several fields, nested paths, valibot)
- **02-keys:** `keygen.ts` (only the CLI line appears in the quick start), `post-quantum.ts`, `public-key-route.ts`
- **03-requests:** `behind-a-proxy.ts`, `errors.ts`, `middleware-order.ts`, `migration.ts`, `streams.ts`
- **04-replay:** `several-processes.ts`
- **05-files:** `upload.ts`, `limits.ts`, `download.ts`
- **06-typed-client:** `generated.ts` (summarised only), `routes.ts`
- **07-channels:** `close-codes.ts`, `reconnect.ts`, `refusals.ts`
- **08-jobs-live:** `behind-a-proxy.ts`, `cli-tail.ts`, `refusals.ts`, `tampering.ts`, `unavailable.ts`

## 3.4 README use cases no page covers

- **Threat model:** what stays readable and what can be changed, as an idea page; the host is not sealed, which matters with several hosts (`audience` per tenant).
- **Post-quantum:** `requirePostQuantum` on both sides, and counting visitors with `stats()`.
- **`encrypted()` in depth:** nested fields, whole-value purpose, issue messages, JSON Schema and OpenAPI.
- **Requests:** `path` behind a proxy; `required:false` rollout with two `encryptedRoute`s, `replay` on the first; middleware order (`cors`, rate limit, `compression`, reply cache); headers removed (conditionals, `Range`, method override).
- **Files and streams:** uploads with the four size limits and `deferBody`; downloads with a hidden `Content-Disposition`; streamed NDJSON and SSE.
- **Replay and payments:** `replayStore(cache)` across processes; the idempotency key in the body for payments.
- **Typed client:** `encryptRoutes`, `routes` with no manifest, `markEncrypted` for better-auth's OpenAPI.
- **Keys:** `publicKeys()` and reloading a key; key functions for a secret manager; the `keygen --id` command and `generateEncryptionKeys`.
- **Channels:** "who may connect" (Origin), "when every message counts", close codes, and `publish` cost (partly covered).
- **Errors:** `response.encrypted`, `PlaintextReplyError` and the refusal codes in the page.
- **Other:** testing in `bun:test`, and the jobs live socket on the server side.

## 3.5 Proposed new pages: /encryption/

All yes-checked pages run their page script under Bun, as the quick start does.

| Address | Title | Meta description (count) | Use case | Files | Checked | Builds on | Size | Search | Group |
|---|---|---|---|---|---|---|---|---|---|
| what-stays-readable | What an encrypted request still shows on the way | What a proxy, a CDN or a log still sees when @bunnery/encryption encrypts a request: the address, headers, cookies and sizes, and what it can and cannot change. (160) | threat model | `server.ts`, `proxy.ts`, `page.ts` | yes, recording proxy | shared proxy in examples/encryption | M | M | One idea at a time (new) |
| post-quantum | Post-quantum encryption in the browser with ML-KEM | How @bunnery/encryption adds ML-KEM-768 to X25519 where the browser has it, how to require it on both sides, and how to count which visitors are protected. (155) | requirePostQuantum, `stats()` | `server.ts`, `page.ts` | yes | 02-keys/post-quantum.ts | M | H | One idea at a time |
| decrypt-and-validate | Decrypt and validate form fields with zod | Decrypt several encrypted fields, nested ones too, and validate the whole form in one zod or valibot schema with @bunnery/encryption, without leaking values. (157) | `encrypted()` fields and paths | `server.ts`, `page.ts` | yes | 01-values/schema.ts | M | M | One idea at a time |
| purpose-and-audience | Keep staging and production encryption apart | Bind each encrypted value to what it is for and to one environment or tenant with @bunnery/encryption's purpose and audience, so a copy opens nowhere else. (155) | purpose, audience, several hosts | `bind.ts` | yes | 01-values/basics.ts | S | L | One idea at a time |
| how-to/generate-keys | Generate an encryption key pair for Bun | Make a @bunnery/encryption key pair with the bunnery-encryption keygen command or in code, give it an id, and keep the private key out of browsers and git. (155) | keygen, generateEncryptionKeys | `keys.ts` | yes | 02-keys/keygen.ts | S | H | How to |
| how-to/load-keys-from-a-secret-manager | Load private keys from a secret manager in Bun | Give @bunnery/encryption its private keys from AWS Secrets Manager, Vault or another store with a key function, and see how it retries and learns a new key. (156) | `keys` function | `server.ts` | yes, stand-in | none | S | M | How to |
| how-to/serve-the-public-key | Serve a public key that apps can reload | Answer the current public key from a Bun route with publicKeys(), let an installed app load it, and see a page notice a replaced key and send its request again. (160) | publicKeys, UNKNOWN_KEY reload | `server.ts`, `page.ts` | yes | 02-keys/public-key-route.ts | S | M | How to |
| how-to/encrypt-file-uploads | Encrypt file uploads from the browser in Bun | Send a form with files encrypted whole, names and types included, with encryptedFetch, store it with @bunnery/common's upload handlers, and set size limits. (156) | uploads, four limits | `server.ts`, `page.ts` | yes | 05-files/upload.ts, limits.ts | M | H | How to |
| how-to/encrypt-file-downloads | Download an encrypted file in the browser | Send a PDF or any other file from a Bun route encrypted, open it in the page with encryptedFetch, and save it under its real name, hidden on the way. (149) | downloads | `server.ts`, `page.ts` | yes | 05-files/download.ts | S | M | How to |
| how-to/stream-encrypted-replies | Stream encrypted NDJSON and server-sent events | Send a Bun route's streamed reply encrypted piece by piece, NDJSON lines or server-sent events, and read each piece in the page the moment it arrives. (150) | streams | `server.ts`, `page.ts` | yes | 03-requests/streams.ts | S | M | How to |
| how-to/stop-replayed-requests | Stop replayed requests to a Bun API | Refuse a copied encrypted request, such as a second payment, with encryptedRoute's replay check, in one process or across servers through @bunnery/cache. (153) | replay, replayStore | `server.ts`, `try.ts` | yes, SQLite with two processes | 04-replay/one-process.ts, several-processes.ts | M | H | How to |
| how-to/stop-a-double-payment | Stop a double payment with encrypted requests | Make an encrypted payment run once when the page retries: an idempotency key in the body, and @bunnery/cache's idempotency middleware after encryptedRoute. (155) | encryption + cache idempotency | `server.ts`, `page.ts` | yes | cache 05-http/idempotency-wiring.ts | M | M | With other packages (new) |
| how-to/encrypt-typed-client-calls | Encrypt typed client calls with encryptRoutes | Encrypt the routes your Bun API marks as encrypted from a @bunnery/client client, using the generated manifest or a route list, with the types unchanged. (153) | encryptRoutes, markEncrypted | `api.ts`, `api.gen.ts`, `client.ts` | yes | 06-typed-client/generated.ts, routes.ts | M | M | With other packages |
| how-to/encrypt-behind-a-proxy | Encrypt requests behind a path-rewriting proxy | Accept encrypted requests when a proxy turns /v1/items into /items or adds to the query: tell encryptedRoute the path the page called, and what that opens. (155) | `path` option | `server.ts`, `proxy.ts`, `page.ts` | yes | 03-requests/behind-a-proxy.ts | S | M | How to |
| how-to/roll-out-encryption | Roll out encryption while old pages are open | Turn on request encryption without breaking pages loaded before the deploy: accept both kinds for a while, refuse copies first, then make encryption required. (158) | `required:false`, two routes | `server.ts` | yes | 03-requests/migration.ts | S | M | How to |
| how-to/order-the-middleware | Use encryption with CORS, rate limits and gzip | Where encryptedRoute goes among cors(), a rate limit, compression(), validation and a response cache in a Bun app, and what each order lets through or breaks. (158) | middleware order | `server.ts` | yes | 03-requests/middleware-order.ts | S | M | How to |
| how-to/handle-encryption-errors | Handle encrypted request errors in the page | Read a refused or failed encrypted request in the browser: which replies to believe, the codes encryptedRoute answers, and what to show the person for each one. (160) | response.encrypted, codes | `page.ts`, `server.ts` | yes | 03-requests/errors.ts | M | M | When it goes wrong |
| how-to/test-encrypted-routes | Test encrypted routes in bun:test | Encrypt requests in a Bun test with the createEncryptor a page uses, send them through your app's fetch() with no port, and check what a proxy would see. (153) | testing | `app.ts`, `app.test.ts` | yes | none (uses `encryptedFetch`'s `fetch` option) | S | M | Test (new) |
| how-to/encrypt-the-jobs-live-socket | Encrypt a jobs API's live socket for scripts | Encrypt the WebSocket of @bunnery/jobs' management API, follow a queue's failures from a CLI over it with a bearer token, and see why a connection ends. (152) | jobs live socket, server side | `server.ts`, `tail.ts` | yes | 08-jobs-live/cli-tail.ts, refusals.ts, unavailable.ts | M | L | With other packages (overlaps `jobs/how-to/watch-live-events`; coordinate) |
| how-to/reconnect-an-encrypted-channel | Keep channel messages exact across reconnects | What an encrypted WebSocket channel loses when its connection drops, how it reconnects with new keys, and how request(), retries and ids keep work exact. (153) | reconnects, close codes | `channel.ts`, `server.ts`, `page.ts` | yes | 07-channels/reconnect.ts, close-codes.ts | M | L | How to |

---

# 4. @bunnery/i18n

## 4.1 What it does

@bunnery/i18n handles ICU MessageFormat messages for Bun and the browser, with no dependency:
- catalogues, with `t` typed from the English, and `rich` tags;
- checks when the instance is created, and `checkMessages`;
- negotiation and fallback chains, RTL isolation, and `Intl` formatters;
- async sources (file, HTTP with ETag, database) with TTL, refresh and `subscribe`;
- machine translation, checked and cached by the English's hash, with limits, provenance, `ready()`, DeepL, LLM and other adapters, and a store through @bunnery/cache;
- pseudo-locales, the testing kit and the `bunnery-i18n` command;
- HTTP middleware, page translations and translated problems;
- React hooks.

The README does not compare itself with i18next or FormatJS, so I propose no migration pages. One note: its message syntax is FormatJS's ICU. A "from react-intl" page would have high search value; decide that separately.

| Export | Purpose |
|---|---|
| `.` | `createI18n`, `defineMessages`, `checkMessages`, `canonicalLocale`, `parseAcceptLanguage`, `localeDirection` (browser-safe) |
| `./http` | `i18nMiddleware`, `i18nRoutes`, `translateProblems`, `I18nRequest` |
| `./react` | `I18nProvider`, `useText`, `useFormat`, `useLocale` |
| `./deepl` | `deeplTranslator` |
| `./llm` | `llmTranslator` |
| `./pseudo` | `pseudoMessages`, `PSEUDO_LOCALES` |
| `./testing` | `fakeTranslator`, `memoryStore`, `runTranslatorConformance` |
| bin `bunnery-i18n` | `extract`, `check`, `types`, `pseudo`, `translate` |

## 4.2 Existing pages

| Address | Use case | Flags |
|---|---|---|
| quick-start | Messages, a French file, middleware negotiation, the `check` command | **Weak title** ("Answer in each visitor's language from Bun"): people search "bun i18n". Try "Translate a Bun server into several languages". Description 132 is under 140 |
| index | Package page | Description 139 is under 140 |
| mistakes | Errors | — |

There are no idea or how-to pages. Outside the section: `ui/how-to/translate-a-dashboard`. @bunnery/nest has only `reference/i18n`, no guide.

## 4.3 Examples no page covers

- **01-messages:** `checks.ts` (partly), `formatting.ts`, `pseudo.ts`
- **02-server:** `middleware.ts` (its `translateProblems` and `i18nRoutes` parts), `more-server.ts`
- **03-sources:** `loading.ts`, `freshness.ts`
- **04-machine:** `translator.ts`, `deepl.ts`, `deepl-options.ts`, `llm.ts`, `limits.ts`
- **05-command-line:** `commands.ts` (extract, pseudo and translate)
- **06-react:** `provider.ts`, `in-the-browser.ts`

## 4.4 README use cases no page covers

- **Writing messages:**
  - ICU plural, select and quoting rules; `rich` tags;
  - typed keys and the `types` command;
  - plural categories for Polish, Russian and Arabic.
- **Choosing a language:** `parseAcceptLanguage`, `canonicalLocale`, the fallback chain, RTL isolation and `dir`.
- **Formatting:** every formatter on `text.format`.
- **Sources:** source functions (ETag, 304, `cache.ttl`, `refreshInterval`, `subscribe`, `close`).
- **Machine translation:**
  - `provenance`, the NDJSON whole-language stream, `limits` and the circuit;
  - `cache.store` shared through @bunnery/cache, and `ready()` for e-mails and jobs;
  - DeepL (formality, glossary, variants, failures), the LLM adapter (`retryable:false`), and Google or another service.
- **Testing:** `fakeTranslator`, `memoryStore`, the conformance kit, and the pseudo-locales.
- **The command:** `extract` (with NDJSON), `check`, `pseudo`, `translate` with `machine.json`.
- **Serving:**
  - `i18nMiddleware` with a cookie, `Vary` and `Content-Language`, and `res.locals` for views;
  - plain `Bun.serve`;
  - `i18nRoutes` with `authorize`;
  - `translateProblems`;
  - React with `storageKey`, `root` and `setLocale("auto")`.
- **With other packages:** Nest `I18nModule` with `@Locale`/`@Text`; @bunnery/ui's `i18n` option and `machineTranslation` (the existing dashboard page covers this).

## 4.5 Proposed new pages: /i18n/

| Address | Title | Meta description (count) | Use case | Files | Checked | Builds on | Size | Search | Group |
|---|---|---|---|---|---|---|---|---|---|
| messages | Plurals and select in ICU messages for Bun | Write messages once in English with ICU plurals, select, numbers and tags using @bunnery/i18n's defineMessages, and see how each language picks the right form. (159) | ICU syntax, quoting | `messages.ts`, `show.ts` | yes | 01-messages/basics.ts | M | H | One idea at a time (new) |
| typed-messages | Type-checked translation keys in TypeScript | Get a compile error for a misspelled message key or argument with @bunnery/i18n, whose t() is typed from the English, and write the key union for other code. (157) | typed `t`, `types` command | `messages.ts`, `typed.ts` | yes (`bun check` + the command) | none | S | M | One idea at a time |
| choosing-a-language | Detect the user's language from Accept-Language | How @bunnery/i18n picks each reader's language from a saved choice, the browser's Accept-Language and your fallback, and finds fr when fr-CA is asked for. (154) | negotiate, parseAcceptLanguage | `negotiate.ts` | yes | 01-messages/formatting.ts | S | H | One idea at a time |
| fallbacks | Fall back to English when a translation is missing | How @bunnery/i18n looks a key up through pt-BR, pt, your fallback language and the English, so a half-translated language still shows a whole page. (147) | lookup order | `fallback.ts` | yes | 01-messages/basics.ts | S | M | One idea at a time |
| formatting | Format dates, numbers and currency per locale | Show prices, numbers, file sizes, durations, dates, relative times and lists the way each reader's language writes them, with @bunnery/i18n on Intl. (148) | `text.format` | `format.ts` | yes | 01-messages/formatting.ts | M | H | One idea at a time |
| right-to-left | Support right-to-left languages like Arabic | Show Arabic, Hebrew and Persian the right way round with @bunnery/i18n: the text direction, names and numbers kept in order, and a mirrored layout. (147) | dir, isolation, localeDirection, ar-XB | `rtl.ts` | yes | 01-messages/formatting.ts, pseudo.ts | S | M | One idea at a time |
| machine-translation | Fill missing translations automatically | How @bunnery/i18n sends a text no person has translated to a machine translator, checks the answer against the English, caches it, and never overrides a human. (159) | MT model, provenance | `translate.ts` | yes, fake translator | 04-machine/translator.ts | M | H | One idea at a time |
| how-to/translate-with-deepl | Translate an app with DeepL in Bun | Fill a language's missing messages with DeepL from your Bun server with @bunnery/i18n's deeplTranslator, keeping placeholders, plurals and tags intact. (151) | deeplTranslator options | `server.ts` | no for real DeepL (a key); a stand-in endpoint is possible | 04-machine/deepl.ts, deepl-options.ts | M | H | Machine translation (new) |
| how-to/translate-with-an-llm | Translate app text with an LLM in Bun | Translate missing messages with any language model through one completion function with @bunnery/i18n's llmTranslator, checked against the English before use. (158) | llmTranslator, retryable | `translate.ts` | no for a real model; yes with the stand-in `model.ts` | 04-machine/llm.ts | M | H | Machine translation |
| how-to/translate-with-google | Translate with Google Cloud Translation in Bun | Use Google Cloud Translation, or any other service, as a @bunnery/i18n translator, keeping placeholders out of its way and letting the checks catch bad answers. (160) | another service | `google.ts` | no, a key | none (README sketch) | S | M | Machine translation |
| how-to/limit-translation-costs | Cap machine translation spend per day | Keep a machine translator within budget with @bunnery/i18n's limits: characters a day, requests a minute, batches, retries and a pause after repeated failures. (159) | limits | `limits.ts` | yes | 04-machine/limits.ts | S | M | Machine translation |
| how-to/share-machine-translations | Share machine translations between servers | Keep @bunnery/i18n's machine translations in Redis, SQL or SQLite through @bunnery/cache, so no restart or second server pays to translate a text again. (152) | `cache.store` over @bunnery/cache | `server.ts` | yes, SQLite cache | 04-machine/limits.ts | S | M | With other packages (new) |
| how-to/load-translation-files | Load translation JSON files in Bun | Keep each language's translations in a JSON file beside your Bun app and load them with @bunnery/i18n, checked against the English as the server starts. (152) | files | `i18n.ts`, `locales/de.json` | yes | 03-sources/loading.ts | S | H | How to (new) |
| how-to/load-translations-from-a-database | Load translations from a database in Bun | Read each language's messages from a database table with a @bunnery/i18n source function, loaded on first use, refreshed on a timer and checked before use. (155) | source function, `subscribe` | `i18n.ts` | yes, bun:sqlite | 03-sources/loading.ts | S | M | How to |
| how-to/reload-translations-from-a-service | Reload translations from a service live | Fetch translations from a translation service or CDN with ETags, keep the stale copy while one reload runs, and see what happens when the service fails. (152) | ETag, ttl, freshness | `i18n.ts`, `service.ts` | yes, local server | 03-sources/freshness.ts | M | M | How to |
| how-to/send-translated-emails | Send e-mails in the reader's language from Bun | Wait for a language's messages before sending an e-mail or a job's report with @bunnery/i18n's ready(), so the text is final and never a fallback that changes. (159) | `ready()`, jobs | `mail.ts` | yes, fake mailer | none | S | M | How to |
| how-to/translate-error-responses | Translate API error messages by code in Bun | Translate the title and detail of a Bun API's problem+json errors into the reader's language by their code with translateProblems, keeping the code for clients. (160) | translateProblems | `server.ts`, `try.ts` | yes | 02-server/middleware.ts | S | M | On a server (new) |
| how-to/remember-the-language | Let visitors pick a language with a cookie | Save a visitor's language choice in a cookie that i18nMiddleware reads before Accept-Language, and send the Vary and Content-Language headers caches need. (154) | cookie, headers | `server.ts`, `try.ts` | yes | 02-server/middleware.ts | S | M | On a server |
| how-to/translate-bun-serve | Translate a plain Bun.serve app | Pick each request's language and answer in it on a plain Bun.serve server with no router, using @bunnery/i18n's negotiate and forLocale in your fetch function. (159) | no router | `server.ts` | yes | 02-server/more-server.ts | S | M | On a server |
| how-to/translate-templates | Use translations in server-rendered templates | Hand a server-rendered view its reader's language with res.locals.t and res.locals.locale from i18nMiddleware, and set the page's lang and dir attributes. (154) | `res.locals` | `server.ts` | yes | 02-server/more-server.ts | S | L | On a server |
| how-to/serve-translations-to-the-browser | Serve translations to the browser from Bun | Answer each language's messages to your pages from a Bun route with i18nRoutes, with ETags and access control, so a translator's key never reaches a browser. (157) | i18nRoutes, authorize | `server.ts`, `page.ts` | yes | 02-server/middleware.ts | S | M | In the browser (new) |
| how-to/translate-a-react-app | Translate a React app with I18nProvider | Show a React 19 app in each reader's language with @bunnery/i18n's I18nProvider and useText, add a language picker that remembers, and load text later. (151) | React | `messages.ts`, `App.tsx`, `render.tsx` | yes (server render); browser part no (Chrome) | 06-react/provider.ts, in-the-browser.ts | M | H | In the browser |
| how-to/links-inside-translations | Put links and bold text inside translations | Mark a link or bold words inside a translated sentence with tags, and render them as React elements or HTML with @bunnery/i18n's rich, so translators move them. (160) | `rich`, `t.rich` | `rich.tsx` | yes | 01-messages/basics.ts | S | M | In the browser |
| how-to/plural-forms | Plural forms for Polish, Russian and Arabic | Write plurals that read right in languages with more forms than English, such as few and many, and let @bunnery/i18n refuse a translation that misses one. (154) | plural categories | `plurals.ts` | yes | 01-messages/checks.ts | S | M | How to |
| how-to/extract-messages | Export messages for translators as JSON | Write your app's English to en.json, with translator notes from JSDoc, or to NDJSON for large apps, with bunnery-i18n extract, and hand it to translators. (154) | extract | `messages.ts` | yes | 05-command-line/commands.ts | S | M | How to |
| how-to/machine-translate-a-locale-file | Machine-translate a locale file before deploy | Fill a fr.json file's missing messages with a machine translator from the bunnery-i18n command, record which ones a machine wrote, and review them. (147) | `translate` command, machine.json | `i18n.config.ts`, `messages.ts` | yes, fake translator in the config | 05-command-line/commands.ts | S | M | Machine translation |
| how-to/translate-a-nestjs-app | Translate a NestJS app on Bun | Answer each request to a NestJS app on Bun in its reader's language with @bunnery/nest's I18nModule, the @Locale and @Text decorators and translated errors. (156) | Nest (could live in /nest/) | `app.module.ts`, `basket.controller.ts`, `main.ts` | yes | none | M | H | With other packages |
| how-to/check-translations-in-ci | Check translations in CI with bunnery-i18n | Fail a build when a translation is missing, has an extra argument or tag, or lacks a plural form, with bunnery-i18n check or checkMessages in a bun:test test. (158) | check, checkMessages | `messages.test.ts` | yes | 01-messages/checks.ts | S | M | Test (new) |
| how-to/test-with-pseudo-locales | Find untranslated text with pseudo-locales | Preview your app in en-XA, accented and 40% longer, and in ar-XB, right to left, both made from the English by @bunnery/i18n, to find hard-coded text. (150) | pseudoMessages, `pseudo` command | `pseudo.ts` | yes | 01-messages/pseudo.ts | S | M | Test |
| how-to/fake-the-translator | Test machine translation without a service | Test @bunnery/i18n's machine translation with fakeTranslator and memoryStore in bun:test, and check a translator adapter of your own with the conformance kit. (158) | testing kit | `translate.test.ts` | yes | 04-machine/helpers/llm.conformance.test.ts | S | L | Test |

---

# 5. Totals

114 new pages: 48 cache, 16 sql, 20 encryption, 30 i18n.
- About 82 can carry a checked "You should see".
- About 32 cannot: they need Postgres, MySQL, MongoDB, S3, Azure, Cloudflare, Upstash, DeepL, an LLM, Google or Chrome.

Four pages could sit in another section instead, and need the owner's say:
- `cache/how-to/make-a-nestjs-route-idempotent` (/nest/);
- `i18n/how-to/translate-a-nestjs-app` (/nest/);
- `encryption/how-to/encrypt-the-jobs-live-socket`, which overlaps `jobs/how-to/watch-live-events`;
- `cache/how-to/warm-a-cache-on-a-schedule`, which combines cache and jobs (check with the jobs owner).

---

# 6. Internal linking

**cache**
- `get-and-set`: link to `typed-caches`, `versions` and `how-to/read-and-write-many-keys`.
- `expiry`: link to `stale-while-revalidate` and `how-to/test-expiry-with-a-fake-clock`.
- `stampedes`: link to `stale-while-revalidate`, `how-to/time-out-a-slow-loader` and `how-to/negative-caching`.
- `tags`: link to `soft-purge` and `how-to/purge-a-cdn-by-tag`.
- `storage`: link to each `how-to/use-*` page, and to `when-the-cache-is-down`, `redundant-drivers` and `how-to/limit-memory-cache-size`.
- `tiers`: link to `redundant-drivers` and `how-to/send-live-updates-from-every-server`.
- `http-caching`: link to `how-to/cache-with-cache-control`, `serve-stale-pages`, `cache-pages-per-language`, `collapse-duplicate-requests`, `cache-streamed-responses` and `purge-a-cdn-by-tag`.
- `idempotency`: link to `share-idempotency-keys`, `retry-a-post-with-the-same-key` and `make-a-nestjs-route-idempotent`, and to `encryption/how-to/stop-a-double-payment`.
- `encryption`: link to `hide-keys`, `encrypt-an-existing-cache`, `load-keys-from-a-kms` and `encrypt-a-database-column`.
- `index`: add a "Coming from another library" line to the five migration pages.
- `mistakes`: link to `when-the-cache-is-down`, `values` and `compression`.

**Other sections into cache**
- `common/rate-limits` (where it says "such as @bunnery/cache's on Redis"): link to `cache/how-to/share-a-rate-limit`.
- `common/live-updates`: link to `cache/how-to/send-live-updates-from-every-server`.
- `nest/cache`: link to `cache/how-to/use-with-nestjs-cache-manager`.
- `encryption/how-to/keep-a-value-encrypted` (the `sealField` paragraph): link to `cache/how-to/encrypt-a-database-column`.

**sql**
- `quick-start`: link to `dialects`, `how-to/upsert-a-row` and `how-to/insert-many-rows`.
- `schema-sync`: link to `migrations-or-sync`, `sync-on-start`, `change-a-column-type`, `add-a-unique-index` and `quote-column-names`.
- `cursors`: link to `how-to/paginate-an-api`.
- `connections`: link to `retry-deadlocks`, `fix-mysql-public-key-retrieval` and `use-a-postgres-schema`.
- `mistakes`: link to `fix-mysql-public-key-retrieval` and `fix-mysql-collation`.
- `index`: link to `share-a-database-between-packages`.
- `jobs/storage` and `auth/database`: link to `share-a-database-between-packages`.

**encryption**
- `index`:
  - "What it cannot do" → `what-stays-readable`;
  - "Is it safe from quantum computers?" → `post-quantum`.
- `quick-start`: link to `decrypt-and-validate`, `how-to/generate-keys` and `purpose-and-audience`.
- `encrypt-a-whole-request`:
  - its "With @bunnery/client" section → `encrypt-typed-client-calls`;
  - its replay and "Know which replies to believe" sections → `stop-replayed-requests`, `stop-a-double-payment` and `handle-encryption-errors`;
  - also link to `encrypt-file-uploads`, `encrypt-file-downloads`, `stream-encrypted-replies`, `order-the-middleware` and `encrypt-behind-a-proxy`.
- `debug-encrypted-requests`: link to `roll-out-encryption` and `test-encrypted-routes`.
- `replace-a-key`: link to `serve-the-public-key` and `load-keys-from-a-secret-manager`.
- `encrypt-a-channel`: link to `reconnect-an-encrypted-channel`.
- `encrypt-the-consoles` and `jobs/how-to/watch-live-events`: link to `encrypt-the-jobs-live-socket`.
- `mistakes`: link to `handle-encryption-errors`.

**i18n**
- `quick-start`: link to `messages`, `choosing-a-language`, `load-translation-files` and `how-to/check-translations-in-ci`.
- `index` ("How it fits together"): link to every idea page and to `translate-a-react-app`.
- `mistakes`: link to `plural-forms`, `limit-translation-costs` and `machine-translation`.
- `ui/how-to/translate-a-dashboard`: link to `machine-translation`, `share-machine-translations` and `test-with-pseudo-locales`.
- `nest/reference/i18n`: link to `translate-a-nestjs-app`.
- `cache/how-to/cache-pages-per-language` and `i18n/how-to/remember-the-language` should link to each other.

None of the proposed titles or descriptions cites a plan, a PR or an issue number.
