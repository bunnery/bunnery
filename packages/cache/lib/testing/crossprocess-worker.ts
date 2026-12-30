/**
 * The child half of the conformance kit's two-process pass (plan §6.2): the
 * kit spawns this file with a JSON job, it builds the same driver the kit is
 * testing — from the job's module path, export and options — and connects it,
 * prints `{"ready":true}`, and waits at the start barrier (its stdin closing)
 * so that its operation and the kit's own side start together. Then it
 * performs the operation and prints the result as one JSON line on stdout.
 *
 * Not a public API: it exists so `runCacheDriverConformance` can check
 * `multiProcess` drivers (increment, lock and stamp visibility from two
 * processes).
 */
import process from "node:process";
import { isArray, parseJson } from "@bunnery/common";
import type { JsonValue } from "@bunnery/common/contract";
import type { CacheDriver } from "../core/types";

/** The job the kit passes on the command line. */
export interface CrossProcessJob {
  /** The absolute path of the module to import for the driver factory. */
  module: string;
  /** The export the factory lives under; defaults to `"default"`. */
  export?: string;
  /** The options passed to the factory, as JSON carried them. */
  options?: JsonValue;
  /** What to do. */
  op: "increment" | "lock" | "stamps" | "pfAdd";
  /** The namespace to work in. */
  ns: string;
  /** The key (for `increment`, `lock` and `pfAdd`). */
  key?: string;
  /** The tag (for `stamps`). */
  tag?: string;
  /** How many increments or lock attempts to make, or elements to add (`pfAdd`). */
  count?: number;
  /** The owner prefix for lock attempts, or the element prefix for `pfAdd` (the parent uses another). */
  ownerPrefix?: string;
}

/** Whether `value` has a driver's required members. */
function isCacheDriver(value: unknown): value is CacheDriver {
  return (
    typeof value === "object" &&
    value !== null &&
    "get" in value &&
    typeof value.get === "function" &&
    "set" in value &&
    typeof value.set === "function" &&
    "close" in value &&
    typeof value.close === "function"
  );
}

/** What the factory made, which must be a driver. */
function readDriver(value: unknown, where: string): CacheDriver {
  if (!isCacheDriver(value)) {
    throw new TypeError(`${where} did not answer a cache driver`);
  }
  return value;
}

/** The factory `module` exports under `name`, as a function of the job's options. */
function readFactory(
  module: unknown,
  name: string,
  where: string,
): (options: JsonValue) => CacheDriver {
  return readCallable(
    typeof module === "object" && module !== null
      ? Object.getOwnPropertyDescriptor(module, name)?.value
      : undefined,
    where,
  );
}

/** `value` as a driver factory: a function whose answer must be a driver. */
function readCallable(
  value: unknown,
  where: string,
): (options: JsonValue) => CacheDriver {
  if (typeof value !== "function") {
    throw new TypeError(`${where} is not a function`);
  }
  return (options) =>
    readDriver(Reflect.apply(value, undefined, [options]), where);
}

/** The job on the command line, parsed; a `TypeError` when it is not one. */
function readJob(value: JsonValue): CrossProcessJob {
  const record =
    typeof value === "object" && value !== null && !isArray(value) ? value : {};
  const field = (name: string): JsonValue | undefined =>
    Object.hasOwn(record, name) ? record[name] : undefined;
  const text = (name: string): string | undefined => {
    const each = field(name);
    return typeof each === "string" ? each : undefined;
  };
  const module = text("module");
  const op = text("op");
  const ns = text("ns");
  const count = field("count");
  if (
    module === undefined ||
    ns === undefined ||
    (op !== "increment" && op !== "lock" && op !== "stamps" && op !== "pfAdd")
  ) {
    throw new TypeError(
      `the cross-process worker's job is not one: ${JSON.stringify(value)}`,
    );
  }
  const name = text("export");
  const options = field("options");
  const key = text("key");
  const tag = text("tag");
  const ownerPrefix = text("ownerPrefix");
  return {
    module,
    op,
    ns,
    ...(name === undefined ? {} : { export: name }),
    ...(options === undefined ? {} : { options }),
    ...(key === undefined ? {} : { key }),
    ...(tag === undefined ? {} : { tag }),
    ...(typeof count === "number" ? { count } : {}),
    ...(ownerPrefix === undefined ? {} : { ownerPrefix }),
  };
}

/** Builds the job's driver. */
async function buildDriver(job: CrossProcessJob): Promise<CacheDriver> {
  const name = job.export ?? "default";
  const factory = readFactory(
    await import(job.module),
    name,
    `${job.module}'s export ${JSON.stringify(name)}`,
  );
  return factory(job.options ?? {});
}

/** Prints one JSON line on stdout, flushed before it resolves. */
async function emit<TValue>(value: TValue): Promise<void> {
  await Bun.write(Bun.stdout, `${JSON.stringify(value)}\n`);
}

/** Performs the job and prints its result as one JSON line. */
async function main(): Promise<void> {
  const job = readJob(parseJson(process.argv[2] ?? "{}"));
  const driver = await buildDriver(job);
  try {
    await driver.connect?.();
    // The start barrier: the kit releases every side at once by closing stdin.
    await emit({ ready: true });
    await Bun.stdin.text();
    switch (job.op) {
      case "increment": {
        if (driver.increment === undefined || job.key === undefined) {
          throw new Error("the driver has no increment, or the job has no key");
        }
        // Ten waves, yielding between them — the kit's own side has the same
        // shape (`incrementInWaves`), so the two genuinely interleave.
        const count = job.count ?? 100;
        const perWave = Math.ceil(count / 10);
        const results: number[] = [];
        for (let done = 0; done < count; done += perWave) {
          const wave = Math.min(perWave, count - done);
          results.push(
            ...(await Promise.all(
              Array.from({ length: wave }, async () =>
                driver.increment!(job.ns, job.key!, 1, null),
              ),
            )),
          );
          await Bun.sleep(0);
        }
        await emit({ results });
        return;
      }
      case "lock": {
        if (driver.acquireLock === undefined || job.key === undefined) {
          throw new Error("the driver has no locks, or the job has no key");
        }
        const prefix = job.ownerPrefix ?? "c-";
        const outcomes = await Promise.all(
          Array.from({ length: job.count ?? 25 }, async (_, index) => {
            const owner = `${prefix}${index}`;
            return (await driver.acquireLock!(job.ns, job.key!, owner, 60_000))
              ? owner
              : undefined;
          }),
        );
        const winners = outcomes.filter(
          (owner): owner is string => owner !== undefined,
        );
        await emit({ acquired: winners.length, winners });
        return;
      }
      case "pfAdd": {
        if (driver.pfAdd === undefined || job.key === undefined) {
          throw new Error("the driver has no pfAdd, or the job has no key");
        }
        // Ten waves of ten concurrent calls, ten elements each (for 1,000):
        // the kit's own side has the same shape.
        const count = job.count ?? 1_000;
        const prefix = job.ownerPrefix ?? "c-";
        const perCall = Math.max(1, Math.floor(count / 100));
        for (let wave = 0; wave < 10; wave++) {
          await Promise.all(
            Array.from({ length: 10 }, async (_, part) =>
              driver.pfAdd!(
                job.ns,
                job.key!,
                Array.from(
                  { length: perCall },
                  (_, i) => `${prefix}${wave}-${part}-${i}`,
                ),
                null,
              ),
            ),
          );
          await Bun.sleep(0);
        }
        await emit({ added: count });
        return;
      }
      case "stamps": {
        if (job.tag === undefined) {
          throw new Error("the job has no tag");
        }
        const now = Date.now();
        await driver.setStamps(job.ns, [job.tag], now, now + 60_000);
        await emit({ stamped: job.tag, at: now });
        return;
      }
      default:
        throw new Error(`unknown op ${JSON.stringify(job.op)}`);
    }
  } finally {
    await driver.close();
  }
}

// Holds the event loop open until `main` settles. On Bun's MySQL and MariaDB
// clients, once a connection has been reserved and released (the SQL
// drivers' counters do exactly that), the next query may not keep the loop
// alive, and a script running under `void main()` exits 0 mid-query with
// nothing printed: oven-sh/bun#27102 (reproduced on 1.4.3; a minimal
// reserve/release or `begin()` script did not reproduce it on
// 1.4.4-canary.1+a0cc096ce, but the floor is 1.4.2). @bunnery/jobs' kit does the
// same (`runScript` in `lib/provider/testing/spawn.ts`). Remove the timer
// once a stable Bun ships the fix.
const keepAlive = setInterval(() => {}, 1 << 30);
void main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? (error.stack ?? error.message) : error,
    );
    process.exit(1);
  })
  .finally(() => {
    clearInterval(keepAlive);
  });
