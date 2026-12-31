/**
 * Type-level assertions for the typed cache (plan §3.13) and V10's
 * `CacheSchemaFrom`. The runtime half lives in the other suites; this half is
 * what a user feels: keys belong to the schema, values come back typed, and
 * `increment` knows which keys are counters. Each `@ts-expect-error` is a
 * negative control — it must error, and it must be there.
 *
 * Checked by `bun run check`, not by `bun test` (`--check` never reads a
 * `*.type-test.ts`).
 */
import type { CompressionEncoding, StandardSchemaV1 } from "@bunnery/common";
import { z } from "zod";
import type {
  CacheValue,
  Cache,
  CacheCipher,
  CacheCompressor,
  CacheDecryptError,
  CacheEntry,
  CacheEventMap,
  CacheFencedReason,
  CacheSchemaFrom,
  CreateCacheOptions,
} from "../lib/index";
import { cacheBusOf, createCache, memoryDriver } from "../lib/index";
import { toKeyvStore } from "../lib/keyv/index";
import { cacheThrottleStore } from "../lib/throttle/index";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

interface User {
  id: number;
  name: string;
}

interface Report {
  title: string;
}

// An interface: what the lint rule `consistent-type-definitions` asks
// for. A type alias works the same (`AliasSchema`, below).
interface Schema {
  [k: `user:${number}`]: User;
  [k: `report:${string}`]: Report;
  config: { dark: boolean };
  [k: `hits:${string}`]: number;
}

const cache = createCache<Schema>({ driver: memoryDriver() });

// A key's value type comes from the schema, template patterns included.
type Get<K extends Extract<keyof Schema, string>> = Awaited<
  ReturnType<typeof cache.get<K>>
>;
type _user = Expect<Equal<Get<`user:${number}`>, User | undefined>>;
type _report = Expect<Equal<Get<"report:q3">, Report | undefined>>;

export async function reads(): Promise<void> {
  await cache.set("user:42", { id: 42, name: "Ada" });
  // @ts-expect-error a Report is not a User
  await cache.set("user:42", { title: "q3" });
  // @ts-expect-error no such key pattern
  await cache.get("usr:42");
  // The loader returns the key's value type.
  await cache.getOrSet("user:42", () => ({ id: 42, name: "Ada" }));
  await cache.getOrSet("user:42", async () => ({ id: 42, name: "Ada" }));
  // @ts-expect-error the loader must return a User
  await cache.getOrSet("user:42", () => 42);
}

export async function countersAndWrap(): Promise<void> {
  // Counters: only number-valued keys.
  await cache.increment("hits:/home");
  await cache.increment("hits:/home", 2, { ttl: 1_000 });
  // @ts-expect-error a User key is not a counter
  await cache.increment("user:42");
  // @ts-expect-error a literal non-number key is not a counter
  await cache.increment("config");

  // wrap: the key builder receives fn's parameters.
  const fetchUser = cache.wrap(
    async (id: number, locale: string) => ({ id, name: locale }),
    {
      key: (id, _locale) => `user:${id}` as const,
    },
  );
  type _fetchUser = Expect<
    Equal<
      typeof fetchUser,
      (id: number, locale: string) => Promise<User | undefined>
    >
  >;
  await fetchUser(1, "en");
  // @ts-expect-error fn's parameters are enforced
  await fetchUser("1", "en");

  // A namespace view keeps the schema.
  type _same = Expect<Equal<ReturnType<typeof cache.namespace>, typeof cache>>;

  // getEntry's metadata.
  type EntryOf<K extends Extract<keyof Schema, string>> = Awaited<
    ReturnType<typeof cache.getEntry<K>>
  >;
  type _entry = Expect<Equal<EntryOf<"user:42">, CacheEntry<User> | undefined>>;
}

/* --- required: getOrSet and wrap answer V (#1013) -------------------- */

export async function requiredValues(flag: boolean): Promise<void> {
  // `required: true` answers the value type itself.
  const user = await cache.getOrSet("user:1", () => ({ id: 1, name: "Ada" }), {
    required: true,
  });
  type _required = Expect<Equal<typeof user, User>>;
  console.log(user.name);
  const asyncUser = await cache.getOrSet(
    "user:1",
    async () => ({ id: 1, name: "Ada" }),
    { required: true, ttl: 1_000, tags: ["users"] },
  );
  type _requiredAsync = Expect<Equal<typeof asyncUser, User>>;

  // Without it the answer may be undefined (a negative marker another call
  // stored), and the type says so: the negative control.
  const maybe = await cache.getOrSet("user:1", () => ({ id: 1, name: "Ada" }));
  type _maybe = Expect<Equal<typeof maybe, User | undefined>>;
  // @ts-expect-error 'maybe' is possibly 'undefined'
  console.log(maybe.name);

  // `required: false`, or a boolean only known at run time, keeps undefined.
  const off = await cache.getOrSet("user:1", () => ({ id: 1, name: "Ada" }), {
    required: false,
  });
  type _off = Expect<Equal<typeof off, User | undefined>>;
  const dynamic = await cache.getOrSet(
    "user:1",
    () => ({ id: 1, name: "Ada" }),
    { required: flag },
  );
  type _dynamic = Expect<Equal<typeof dynamic, User | undefined>>;

  // A loader that may itself answer undefined does not get the narrow type,
  // even with `required: true` (at run time its undefined rejects).
  const find = (): User | undefined => undefined;
  const found = await cache.getOrSet("user:1", find, { required: true });
  type _found = Expect<Equal<typeof found, User | undefined>>;
  console.log(asyncUser, off, dynamic, found);

  // @ts-expect-error the loader must still return a User
  await cache.getOrSet("user:1", () => 42, { required: true });

  // wrap: the wrapped function answers `Promise<V>` with `required: true`.
  const load = cache.wrap(async (id: number) => ({ id, name: `user ${id}` }), {
    key: (id) => `user:${id}` as const,
    required: true,
  });
  type _load = Expect<Equal<typeof load, (id: number) => Promise<User>>>;
  const loaded = await load(2);
  console.log(loaded.name);
  const loose = cache.wrap(async (id: number) => ({ id, name: `user ${id}` }), {
    key: (id) => `user:${id}` as const,
  });
  type _loose = Expect<
    Equal<typeof loose, (id: number) => Promise<User | undefined>>
  >;
  // @ts-expect-error without required the wrapped answer may be undefined
  console.log((await loose(2)).name);
}

/* --- a schema is an interface or a type alias ----------------------- */

// The schema constraint checks a schema against itself, so an interface
// (no implicit index signature) is accepted where `Record<string, unknown>`
// refused it with TS2344. A type alias of the same members still works.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type alias on purpose: both spellings of a schema are covered
type AliasSchema = {
  [k: `user:${number}`]: User;
  config: { dark: boolean };
};
const aliased = createCache<AliasSchema>({ driver: memoryDriver() });
type _aliasUser = Expect<
  Equal<
    Awaited<ReturnType<typeof aliased.get<`user:${number}`>>>,
    User | undefined
  >
>;

// The interface schema reaches every function that takes a cache.
export function takesInterfaceCache(typed: Cache<Schema>): void {
  void cacheBusOf(typed);
  void cacheThrottleStore(typed);
  void toKeyvStore(typed);
}
takesInterfaceCache(cache);

export async function schemaShapes(): Promise<void> {
  // @ts-expect-error not a key of the alias schema
  await aliased.get("usr:1");
  // @ts-expect-error a Report is not a User
  await aliased.set("user:1", { title: "q3" });
}

// @ts-expect-error a primitive is not a schema
void createCache<string>({ driver: memoryDriver() });
// @ts-expect-error nor is a number
void createCache<number>({ driver: memoryDriver() });

// The bare function's return type is still the untyped cache: any string
// key, `CacheValue` values (a constraint of `object` alone would read as a
// cache with no keys here).
type Bare = ReturnType<typeof createCache>;
type _bareGet = Expect<
  Equal<Awaited<ReturnType<Bare["get"]>>, CacheValue | undefined>
>;
export async function bareKeys(bare: Bare): Promise<void> {
  await bare.set("any:key", 1);
}

/* --- V10: CacheSchemaFrom ------------------------------------------- */

const UserSchema = z.object({ id: z.number(), name: z.string() });

// The map of patterns to schemas becomes the cache's schema.
type FromValidate = CacheSchemaFrom<{
  "user:*": typeof UserSchema;
  config: StandardSchemaV1<unknown, { dark: boolean }>;
}>;
type _fromValidate = Expect<
  Equal<
    FromValidate,
    {
      [k: `user:${string}`]: { id: number; name: string };
      config: { dark: boolean };
    }
  >
>;

// `createCache({ validate })` with no explicit schema infers it from the map.
const validated = createCache({
  driver: memoryDriver(),
  validate: { "user:*": UserSchema },
});
type _validated = Expect<
  Equal<
    Awaited<ReturnType<typeof validated.get>>,
    { id: number; name: string } | undefined
  >
>;

export async function validateReads(): Promise<void> {
  await validated.set("user:1", { id: 1, name: "Ada" });
  // @ts-expect-error the inferred schema refuses a wrong value
  await validated.set("user:1", { id: "1" });
}

/* --- the untyped cache, and the json codec's Jsonify view ----------- */

const untyped = createCache({ driver: memoryDriver() });
type _untyped = Expect<
  Equal<Awaited<ReturnType<typeof untyped.get>>, CacheValue | undefined>
>;
type _untypedOptions = Expect<
  Equal<CreateCacheOptions["driver"], import("../lib/index").CacheDriver>
>;
void untyped;

// With `codec: "json"`, a Date field reads back as a string: the type applies
// Jsonify, so it stays truthful (§3.13).
interface WithDate {
  at: Date;
}
const json = createCache<{ [k: `snap:${string}`]: WithDate }>({
  driver: memoryDriver(),
  codec: "json",
});
type _json = Expect<
  Equal<Awaited<ReturnType<typeof json.get>>, { at: string } | undefined>
>;
void json;
void validated;

/* --- the `fenced` event says which mechanism dropped the write ------- */

type _fencedReason = Expect<
  Equal<CacheEventMap["fenced"]["reason"], CacheFencedReason>
>;
type _fencedReasons = Expect<Equal<CacheFencedReason, "fence" | "local">>;
untyped.on("fenced", ({ reason }) => {
  // @ts-expect-error -- a closed union: a reason outside it is a compile error
  void (reason === "remote");
});

/* --- compression: @bunnery/common's spellings, user compressors, per call -- */

// The algorithm names are @bunnery/common's `CompressionEncoding`, so the two
// cannot drift (the encryption plan's §8.5).
type _algorithm = Expect<
  Equal<
    NonNullable<Exclude<CreateCacheOptions["compress"], false>>["algorithm"],
    CompressionEncoding | CacheCompressor | undefined
  >
>;
const compressed = createCache({
  driver: memoryDriver(),
  compress: {
    algorithm: {
      id: 128,
      compress: (bytes) => bytes,
      // Either function may answer a promise.
      decompress: async (bytes, maxOutputLength: number) =>
        await Promise.resolve(bytes.subarray(0, maxOutputLength)),
    },
    previous: [],
  },
});
void createCache({ driver: memoryDriver(), compress: { algorithm: "br" } });
// @ts-expect-error -- "br" is the name, as in HTTP, not "brotli"
void createCache({ driver: memoryDriver(), compress: { algorithm: "brotli" } });
void compressed.set("k", 1, { compress: false });
void compressed.getOrSet("k", () => 1, { compress: false });
// @ts-expect-error -- per call, compression can only be turned off
void compressed.set("k", 1, { compress: true });

/* --- encryption: keys, a keys function, user ciphers, the events ----- */

void createCache({
  driver: memoryDriver(),
  encrypt: {
    keys: [{ id: "2026-10", key: "base64 or hex string" }],
    aad: "prod",
    acceptUnencrypted: false,
  },
});
// A keys function may be sync or async (a KMS).
void createCache({
  driver: memoryDriver(),
  encrypt: { keys: () => [{ id: "a", key: new Uint8Array(32) }] },
});
void createCache({
  driver: memoryDriver(),
  encrypt: {
    keys: async () => await Promise.resolve([{ id: "a", key: "k" }]),
    keyRefresh: 300_000,
  },
});
const sealing: CacheCipher = {
  id: 200,
  seal: (plaintext) => plaintext,
  open: async (sealed) => await Promise.resolve(sealed),
};
void createCache({
  driver: memoryDriver(),
  encrypt: { cipher: sealing, previous: [sealing] },
});
void createCache({
  driver: memoryDriver(),
  // @ts-expect-error -- the built-in is "aes-256-gcm"; others are a CacheCipher
  encrypt: { cipher: "chacha20-poly1305", keys: [] },
});
type _contextAad = Expect<
  Equal<Parameters<CacheCipher["seal"]>[1]["aad"], Uint8Array>
>;
type _reason = Expect<
  Equal<
    CacheDecryptError["reason"],
    "auth" | "unknown-key" | "unencrypted" | "malformed" | "cipher"
  >
>;
type _hitKeyId = Expect<
  Equal<CacheEventMap["hit"]["keyId"], string | undefined>
>;
type _staleKeyId = Expect<
  Equal<CacheEventMap["stale-hit"]["keyId"], string | undefined>
>;
type _phases = Expect<
  Equal<
    Extract<CacheEventMap["error"]["phase"], "encrypt" | "decrypt">,
    "encrypt" | "decrypt"
  >
>;

/* ------------------------------------------------------------------ */
/* The optional fenced batch (speed work item 6)                       */
/* ------------------------------------------------------------------ */

/** A driver written before `setManyFenced` existed: the contract still takes it as it is. */
const olderDriver: import("../lib/index").CacheDriver = {
  name: "older",
  capabilities: {
    multiProcess: false,
    ttl: "sweep",
    atomicIncrement: false,
    lock: false,
    tags: "index",
    fence: "atomic",
    bus: "none",
  },
  close: async () => {},
  get: async () => undefined,
  getMany: async (_ns, keys) => keys.map(() => undefined),
  set: async () => "stored",
  setMany: async () => {},
  delete: async () => 0,
  clear: async () => {},
  getStamps: async () => new Map(),
  setStamps: async () => {},
};
void olderDriver;

type _FencedWriteShape = Expect<
  Equal<
    import("../lib/index").FencedWrite,
    {
      entry: import("../lib/index").StoredEntry;
      fence?: import("../lib/index").TagFence;
    }
  >
>;

/** A batch must answer an outcome per write, not nothing. */
const wrongBatch: Pick<import("../lib/index").CacheDriver, "setManyFenced"> = {
  // @ts-expect-error -- setManyFenced answers each write's outcome
  setManyFenced: async () => {},
};
void wrongBatch;

// Distinct counts: one element or a list, a TTL, one key or a union.
type _PfAdd = Expect<Equal<ReturnType<typeof cache.pfAdd>, Promise<boolean>>>;
type _PfCount = Expect<
  Equal<ReturnType<typeof cache.pfCount>, Promise<number>>
>;
void cache.pfAdd("ips:alice", "203.0.113.1", { ttl: 3_600_000 });
void cache.pfAdd("ips:alice", ["203.0.113.1", "203.0.113.2"], { ttl: null });
void cache.pfCount(["ips:alice", "ips:bob"]);
// @ts-expect-error -- elements are strings
void cache.pfAdd("ips:alice", [1, 2]);
const pfOptions: import("../lib/index").PfAddOptions = { ttl: 60_000 };
void pfOptions;
type _DistinctCapability = Expect<
  Equal<
    import("../lib/index").CacheDriverCapabilities["distinctCount"],
    boolean | undefined
  >
>;
type _DriverPfAdd = Expect<
  Equal<
    NonNullable<import("../lib/index").CacheDriver["pfAdd"]>,
    (
      ns: string,
      key: string,
      elements: readonly string[],
      ttl: number | null,
    ) => Promise<boolean>
  >
>;

// cacheBusOf (bunnery#804): the cache's bus, or undefined; a namespace view
// and any schema take it.
type _CacheBusOf = Expect<
  Equal<
    ReturnType<typeof import("../lib/index").cacheBusOf>,
    import("../lib/index").CacheBus | undefined
  >
>;
void (async () => {
  const { cacheBusOf } = await import("../lib/index");
  const bus = cacheBusOf(cache.namespace("tenant"));
  await bus?.publish({ type: "set", namespace: "bans", keys: ["log"], at: 0 });
  // @ts-expect-error -- a hand-made object is not a Cache
  cacheBusOf({ name: "nope" });
})();
