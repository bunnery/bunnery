/**
 * The child half of the security store kit's two-process pass (storage.md
 * §9): `runSecurityStoreConformance` spawns this file with a JSON job; it
 * builds the same store the kit tests — from the job's module path, export
 * and options — connects it, prints `{"ready":true}`, and waits at the start
 * barrier (its stdin closing), so its side and the kit's start together.
 * Then it races the kit for the same document and the same policy's head,
 * retrying each refused write, and prints what it won as one JSON line; or,
 * for a job with `bans`, writes CAPTCHA bans of the subjects the kit writes
 * too, each asking on its own profile, and prints how many.
 *
 * Not a public API: it runs at load, which is why `package.json`'s
 * `sideEffects` lists it.
 */
import type { JsonValue } from "@bunnery/contract";
import type { SecurityStoreDriver } from "../store/types";
import process from "node:process";
import { isArray } from "@bunnery/common";
import { parseJson } from "@bunnery/contract";
import { isJsonObject, isRecord } from "../policy/unchecked";
import { raceBans, raceStore } from "./race";
import type { StoreBanRace } from "./race";

/** The job the kit passes on the command line. */
export interface StoreCrossProcessJob {
  /** The absolute path of the module the store's factory lives in. */
  readonly module: string;
  /** The factory's export; default `"default"`. */
  readonly export?: string;
  /** What the factory is called with. */
  readonly options?: JsonValue;
  /** The document both sides race to write. */
  readonly docId: string;
  /** The policy both sides race to append to. */
  readonly policyId: string;
  /** How many writes and appends to win. */
  readonly count: number;
  /** This side's label, in the version ids it appends. */
  readonly side: string;
  /** When given, this side runs the ban race instead (see {@link raceBans}). */
  readonly bans?: StoreBanRace;
}

/** A store module's factory, as the kit's harness names it. */
type StoreFactory = (options: JsonValue) => SecurityStoreDriver;

/** Whether `value` is a function: a store's factory, whose answer the race then uses. */
function isFactory(value: unknown): value is StoreFactory {
  return typeof value === "function";
}

/** Reads the factory `name` exports from the imported `mod`. */
function readFactory(mod: unknown, name: string): StoreFactory {
  const found = isRecord(mod) ? mod[name] : undefined;
  if (!isFactory(found)) {
    throw new TypeError(`the store module exports no factory "${name}"`);
  }
  return found;
}

/** Reads the job the kit passed on the command line. */
function readJob(text: string): StoreCrossProcessJob {
  const job = parseJson(text);
  if (
    !isJsonObject(job) ||
    typeof job.module !== "string" ||
    typeof job.docId !== "string" ||
    typeof job.policyId !== "string" ||
    typeof job.count !== "number" ||
    typeof job.side !== "string" ||
    (job.export !== undefined && typeof job.export !== "string")
  ) {
    throw new TypeError("the cross-process job is malformed");
  }
  const { bans } = job;
  return {
    module: job.module,
    ...(job.export === undefined ? {} : { export: job.export }),
    ...(job.options === undefined ? {} : { options: job.options }),
    docId: job.docId,
    policyId: job.policyId,
    count: job.count,
    side: job.side,
    ...(isJsonObject(bans) &&
    isArray(bans.subjects) &&
    typeof bans.profile === "string" &&
    typeof bans.rounds === "number"
      ? {
          bans: {
            subjects: bans.subjects.filter(
              (subject) => typeof subject === "string",
            ),
            profile: bans.profile,
            rounds: bans.rounds,
          },
        }
      : {}),
  };
}

/** Prints one JSON line on stdout, flushed before it resolves. */
async function emit(value: JsonValue | object): Promise<void> {
  await Bun.write(Bun.stdout, `${JSON.stringify(value)}\n`);
}

/** Builds the store, waits at the barrier, races, and prints what it won. */
async function main(): Promise<void> {
  const job = readJob(process.argv[2] ?? "{}");
  const factory = readFactory(
    await import(job.module),
    job.export ?? "default",
  );
  const store = factory(job.options ?? {});
  try {
    await store.connect();
    await emit({ ready: true });
    await Bun.stdin.text();
    await emit(
      job.bans === undefined
        ? await raceStore(store, job)
        : { written: await raceBans(store, job.bans) },
    );
  } finally {
    await store.close();
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    // A failed child exits non-zero with its error on stderr; the kit reports both.
    console.error(error);
    process.exit(1);
  });
}
