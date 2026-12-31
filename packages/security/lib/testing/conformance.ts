/**
 * `runSecurityStoreConformance`: the contract every security
 * store keeps, as a `bun:test` suite. A driver runs it in its own tests:
 *
 * ```ts
 * import { runSecurityStoreConformance } from "@bunnery/security/testing";
 *
 * await runSecurityStoreConformance("my-store", async () => {
 *   const store = myStore({ ... });
 *   return { store, cleanup: () => removeMyData() };
 * });
 * ```
 *
 * The factory is called once per case, so each case starts on an empty
 * store, and once more before the suite registers, for the capabilities the
 * cases are gated on (a case a capability does not cover is reported as
 * skipped, by name). Await the call at the test file's top level.
 *
 * What it checks: documents with revisions (a write naming a stale revision
 * is refused with the document as it is, two racing writers never both
 * win, a closed read with `{ open: false }` answers the same documents and
 * pages); policy versions (the head moves by compare-and-set, numbers have no
 * holes, racing publishers never fork the head); the change feed (every
 * write and only writes, in order, complete, pushed where the driver
 * pushes); pages (empty, last, stable under concurrent inserts, cursors
 * bound to their walk); refused input; the schema's baseline (a fresh one
 * has no drift); and, for a `multiProcess` driver, the same races from two
 * processes.
 */
import type {
  BanInputRecord,
  AuditInput,
  SecurityStoreDriver,
  StoredDoc,
} from "../store/types";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";
import { AUDIT_GENESIS_HASH, banId } from "../store/shared";
import { analyticsConformance } from "./analyticsConformance";
import { headOf, raceBans, raceStore } from "./race";
import { isArray } from "@bunnery/common";
import { parseJson } from "@bunnery/contract";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { StoreCrossProcessJob } from "./crossprocess-worker";
import { isJsonObject } from "../policy/unchecked";
import type { StoreCrossProcessResult } from "./race";
import { wrongInput } from "./wrong";

/** What the factory answers. */
export interface StoreConformanceInstance {
  /** The store under test, empty. */
  readonly store: SecurityStoreDriver;
  /** Run after the case, once the store is closed: removes its data. */
  readonly cleanup?: () => PromiseLike<void> | void;
}

/** The store's factory: called once per case. */
export type StoreConformanceFactory = () =>
  StoreConformanceInstance | Promise<StoreConformanceInstance>;

/** How the two-process pass builds the same store in a child process. */
export interface StoreConformanceCrossProcess {
  /**
   * The absolute path of the module the factory lives in: a file path, such
   * as `fileURLToPath(new URL("./store.ts", import.meta.url))`, not a URL's
   * `pathname`, which keeps a space as `%20`.
   */
  readonly module: string;
  /** The factory's export; default `"default"`. */
  readonly export?: string;
  /**
   * What the child's factory is called with: it must open the same store
   * the parent's factory opened for the case. Called per case with the
   * parent's store, so it can name the case's file or prefix. It reaches
   * the child as JSON, so it is JSON data: a JSON value, or an object whose
   * members are, a member that is `undefined` left out.
   */
  readonly options: (
    store: SecurityStoreDriver,
  ) => JsonValue | { readonly [member: string]: JsonValue | undefined };
}

/** The harness's options as the child reads them: an `undefined` member left out. */
function childOptions(
  options: ReturnType<StoreConformanceCrossProcess["options"]>,
): JsonValue {
  if (typeof options !== "object" || options === null || Array.isArray(options))
    return options;
  const json: JsonObject = {};
  for (const [member, value] of Object.entries(options)) {
    if (value !== undefined) json[member] = value;
  }
  return json;
}

/** `runSecurityStoreConformance`'s options. */
export interface StoreConformanceOptions {
  /**
   * How the two-process pass builds the store in a child. Required when the
   * driver advertises `multiProcess`: a claim without it fails the pass
   * rather than skipping it.
   */
  readonly crossProcess?: StoreConformanceCrossProcess;
  /** The races' size: writes and appends each side wins. Default 20. */
  readonly raceSize?: number;
}

/** How long a case that starts a second process may take, ms. */
const CROSS_PROCESS_TIMEOUT_MS = 30_000;

/** Runs `body` on a fresh store from `factory`, closing and cleaning up after. */
async function withStore(
  factory: StoreConformanceFactory,
  body: (store: SecurityStoreDriver) => Promise<void>,
): Promise<void> {
  const { store, cleanup } = await factory();
  try {
    await store.connect();
    await body(store);
  } finally {
    await store.close();
    await cleanup?.();
  }
}

/** Whether `promise` rejects. */
async function rejects<TAnswer>(
  promise: () => Promise<TAnswer>,
): Promise<boolean> {
  try {
    await promise();
    return false;
  } catch {
    return true;
  }
}

/** Every item of a document walk, page by page. */
async function walk(
  store: SecurityStoreDriver,
  query: Parameters<SecurityStoreDriver["list"]>[1],
  between?: () => Promise<void>,
): Promise<StoredDoc[]> {
  const seen: StoredDoc[] = [];
  let cursor: string | undefined;
  for (let pages = 0; pages < 1_000; pages++) {
    const page = await store.list("service", { ...query, cursor });
    seen.push(...page.items);
    if (page.next === undefined) return seen;
    cursor = page.next;
    await between?.();
  }
  throw new Error("the walk never ended");
}

/** Reads the race's result line: what the child won. */
function readRaceResult(value: JsonValue): StoreCrossProcessResult {
  const numbers = (list: JsonValue | undefined): number[] =>
    isArray(list) ? list.filter((item) => typeof item === "number") : [];
  const strings = (list: JsonValue | undefined): string[] =>
    isArray(list) ? list.filter((item) => typeof item === "string") : [];
  if (!isJsonObject(value)) {
    throw new TypeError("the cross-process worker answered no result");
  }
  return {
    revisions: numbers(value.revisions),
    versions: strings(value.versions),
    audit: numbers(value.audit),
  };
}

/** Reads the ban race's result line: how many bans the child wrote. */
function readBanResult(value: JsonValue): { written: number } {
  const written = isJsonObject(value) ? value.written : undefined;
  if (typeof written !== "number") {
    throw new TypeError("the cross-process worker answered no ban count");
  }
  return { written };
}

/** Spawns the worker for one side of the two-process race; resolves once it is ready. */
async function startWorker<T>(
  job: StoreCrossProcessJob,
  read: (value: JsonValue) => T,
): Promise<{
  go: () => void;
  result: Promise<T>;
}> {
  // A file path, not the URL's pathname, which keeps a space as "%20" (and
  // is "/C:/…" on Windows), so the worker would not be found.
  const worker = fileURLToPath(
    new URL("./crossprocess-worker.ts", import.meta.url),
  );
  const child = Bun.spawn({
    cmd: [process.execPath, worker, JSON.stringify(job)],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = new Response(child.stderr).text();
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  const nextLine = async (): Promise<string | undefined> => {
    for (;;) {
      const newline = buffered.indexOf("\n");
      if (newline !== -1) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        return line;
      }
      const { done, value } = await reader.read();
      if (done) {
        const rest = buffered;
        buffered = "";
        return rest === "" ? undefined : rest;
      }
      buffered += decoder.decode(value, { stream: true });
    }
  };
  const failed = async (): Promise<never> => {
    void child.stdin.end();
    const code = await child.exited;
    throw new Error(
      `the cross-process worker exited ${code}: ${(await stderr).trim()}`,
    );
  };
  const ready = await nextLine();
  const greeting = ready === undefined ? undefined : parseJson(ready);
  if (!isJsonObject(greeting) || greeting.ready !== true) {
    return await failed();
  }
  return {
    go: () => {
      void child.stdin.end();
    },
    result: (async () => {
      const line = await nextLine();
      const code = await child.exited;
      if (code !== 0 || line === undefined) return await failed();
      return read(parseJson(line));
    })(),
  };
}

/** The security store kit; see the module's description. */
export async function runSecurityStoreConformance(
  name: string,
  factory: StoreConformanceFactory,
  options: StoreConformanceOptions = {},
): Promise<void> {
  const probe = await factory();
  const { capabilities } = probe.store;
  const hasSync = probe.store.syncSchema !== undefined;
  const hasSubscribe = probe.store.subscribe !== undefined;
  const analyticsOperations = (
    [
      "appendEvents",
      "addCounters",
      "listEvents",
      "series",
      "topK",
      "rollup",
      "deleteBefore",
    ] as const
  ).filter((operation) => typeof probe.store[operation] === "function");
  await probe.store.close();
  await probe.cleanup?.();
  const raceSize = options.raceSize ?? 20;
  /** A case gated on `when`: skipped, by name, when it does not hold. */
  const gated = (when: boolean) => (when ? test : test.skip);

  describe(`security store conformance: ${name}`, () => {
    test("advertises its capabilities, and refuses writes only when read-only", () => {
      for (const flag of [
        "durable",
        "multiProcess",
        "multiHost",
        "transactions",
        "analytics",
        "cidrQuery",
        "readOnly",
      ] as const) {
        expect(typeof capabilities[flag]).toBe("boolean");
      }
      expect(["push", "poll"]).toContain(capabilities.changeFeed);
      if (capabilities.changeFeed === "push") expect(hasSubscribe).toBe(true);
      // The analytics operations are there exactly when it says so: all or none.
      expect(analyticsOperations).toHaveLength(capabilities.analytics ? 7 : 0);
    });

    test("connect and close are idempotent", async () => {
      const { store, cleanup } = await factory();
      await store.connect();
      await store.connect();
      await store.close();
      await store.close();
      await cleanup?.();
    });

    if (capabilities.readOnly) {
      test("refuses every write", async () => {
        await withStore(factory, async (store) => {
          expect(await rejects(() => store.put("service", "a", {}, null))).toBe(
            true,
          );
          expect(await rejects(() => store.delete("service", "a", 1))).toBe(
            true,
          );
          expect(
            await rejects(() =>
              store.appendVersion("p", { id: "v", policy: {} }, null),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.putBundle("s", { version: 1, bundle: {} }, null),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.appendAudit(auditInput(AUDIT_GENESIS_HASH, 1), null),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.appendAuditAtHead((head) =>
                auditInput(head?.hash ?? AUDIT_GENESIS_HASH, 1),
              ),
            ),
          ).toBe(true);
          expect(await rejects(() => store.incrementCounter("c", 1_000))).toBe(
            true,
          );
          expect(await rejects(() => store.claimKey("c", 1_000))).toBe(true);
          expect(
            await rejects(() => store.upsertBan(banInput("203.0.113.1"))),
          ).toBe(true);
        });
      });
      return;
    }

    describe("documents and revisions", () => {
      test("create, read, update, delete, each by the revision it read", async () => {
        await withStore(factory, async (store) => {
          expect(await store.get("service", "a")).toBeUndefined();
          const created = await store.put("service", "a", { n: 1 }, null);
          expect(created).toMatchObject({ ok: true, revision: 1 });
          const read = await store.get("service", "a");
          expect(read).toMatchObject({
            kind: "service",
            id: "a",
            revision: 1,
            doc: { n: 1 },
          });
          expect(typeof read?.updatedAt).toBe("number");
          expect(await store.put("service", "a", { n: 2 }, 1)).toMatchObject({
            ok: true,
            revision: 2,
          });
          // A stale revision, and a create over an existing one: refused, with the document as it is.
          const stale = await store.put("service", "a", { n: 9 }, 1);
          expect(stale.ok).toBe(false);
          expect(!stale.ok && stale.conflict).toMatchObject({
            revision: 2,
            doc: { n: 2 },
          });
          const again = await store.put("service", "a", { n: 9 }, null);
          expect(!again.ok && again.conflict?.revision).toBe(2);
          // An update of a missing document: refused, with nothing.
          const missing = await store.put("service", "b", {}, 3);
          expect(missing).toEqual({ ok: false, conflict: undefined });
          expect(await store.delete("service", "a", 1)).toBe(false);
          expect(await store.delete("service", "a", 2)).toBe(true);
          expect(await store.get("service", "a")).toBeUndefined();
          expect(await store.delete("service", "a", 2)).toBe(false);
        });
      });

      test("kinds are apart, and a body round-trips as JSON", async () => {
        await withStore(factory, async (store) => {
          await store.put("service", "x", { kind: "service" }, null);
          await store.put("group", "x", { kind: "group" }, null);
          expect((await store.get("group", "x"))?.doc).toEqual({
            kind: "group",
          });
          const body = {
            a: [1, "two", null, { b: true }],
            c: "é ✓",
            d: undefined,
            e: 1.5,
          };
          await store.put("operator", "u", body, null);
          expect((await store.get("operator", "u"))?.doc).toEqual({
            a: [1, "two", null, { b: true }],
            c: "é ✓",
            e: 1.5,
          });
          const scalars: [string, JsonValue][] = [
            ["s", "text"],
            ["n", 42],
            ["z", null],
            ["l", [1]],
          ];
          for (const [id, value] of scalars) {
            await store.put("approval", id, value, null);
            expect((await store.get("approval", id))?.doc).toEqual(value);
          }
          // A read is a copy: changing it changes nothing stored.
          const doc = (await store.get("operator", "u"))!.doc;
          const list = isJsonObject(doc) ? doc.a : undefined;
          if (!isArray(list)) throw new Error("the stored list is missing");
          list.push("mutated");
          const again = (await store.get("operator", "u"))!.doc;
          expect(isJsonObject(again) ? again.a : undefined).toHaveLength(4);
        });
      });

      test("partner clients and settings are documents, each write in the feed", async () => {
        await withStore(factory, async (store) => {
          const { head: start } = await store.changesSince(0n, 1);
          const partner = {
            id: "acme-orders",
            requestSigning: {
              alg: "hmac-sha256",
              secrets: [
                {
                  keyId: "h1",
                  secret: "c2VjcmV0LXRleHQ",
                  registeredAt: 1_798_200_000_000,
                },
              ],
            },
            keyIds: { h1: "an HMAC signing secret" },
          };
          expect(
            await store.put("partnerClient", "acme-orders", partner, null),
          ).toMatchObject({ ok: true, revision: 1 });
          await store.put(
            "partnerSettings",
            "default",
            { publicOrigin: "https://api.example.com" },
            null,
          );
          expect(
            (await store.get("partnerClient", "acme-orders"))?.doc,
          ).toEqual(partner);
          expect(await store.get("partnerClient", "default")).toBeUndefined();
          expect(
            (await store.list("partnerClient", { limit: 10 })).items.map(
              (doc) => doc.id,
            ),
          ).toEqual(["acme-orders"]);
          expect(await store.delete("partnerClient", "acme-orders", 1)).toBe(
            true,
          );
          const { changes } = await store.changesSince(start, 10);
          expect(changes.map((c) => [c.kind, c.id, c.deleted])).toEqual([
            ["partnerClient", "acme-orders", false],
            ["partnerSettings", "default", false],
            ["partnerClient", "acme-orders", true],
          ]);
        });
      });

      test("refuses a policy head written by hand, and malformed input", async () => {
        await withStore(factory, async (store) => {
          expect(await rejects(() => store.put("policy", "p", {}, null))).toBe(
            true,
          );
          expect(await rejects(() => store.delete("policy", "p", 1))).toBe(
            true,
          );
          expect(await rejects(() => store.get(wrongInput("nope"), "a"))).toBe(
            true,
          );
          expect(await rejects(() => store.get("service", ""))).toBe(true);
          expect(
            await rejects(() => store.get("service", "x".repeat(201))),
          ).toBe(true);
          expect(await rejects(() => store.put("service", "a", {}, 0))).toBe(
            true,
          );
          expect(
            await rejects(() =>
              store.put("service", "a", wrongInput(1n), null),
            ),
          ).toBe(true);
          expect(await rejects(() => store.list("service", { limit: 0 }))).toBe(
            true,
          );
          expect(
            await rejects(() => store.list("service", { limit: 1_001 })),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.list("service", { limit: 1, sort: wrongInput("name") }),
            ),
          ).toBe(true);
        });
      });

      test(`two racing writers never both win (${raceSize} rounds)`, async () => {
        await withStore(factory, async (store) => {
          await store.put("service", "race", { n: 0 }, null);
          for (let round = 1; round <= raceSize; round++) {
            const results = await Promise.all(
              Array.from(
                { length: 4 },
                async (_, side) =>
                  await store.put("service", "race", { side }, round),
              ),
            );
            expect(results.filter((result) => result.ok)).toHaveLength(1);
          }
          expect((await store.get("service", "race"))?.revision).toBe(
            raceSize + 1,
          );
          const creates = await Promise.all(
            Array.from(
              { length: 4 },
              async (_, side) =>
                await store.put("service", "fresh", { side }, null),
            ),
          );
          expect(creates.filter((result) => result.ok)).toHaveLength(1);
        });
      });

      test("a closed read ({ open: false }) answers the same documents, revisions and pages as an opened one", async () => {
        await withStore(factory, async (store) => {
          const ids = ["c0", "c1", "c2", "c3", "c4"];
          for (const id of ids) {
            await store.put("service", id, { id, nested: { n: 1 } }, null);
          }
          await store.put("service", "c2", { id: "c2", nested: { n: 2 } }, 1);
          const shape = (doc: StoredDoc | undefined) =>
            doc === undefined
              ? undefined
              : {
                  kind: doc.kind,
                  id: doc.id,
                  revision: doc.revision,
                  updatedAt: doc.updatedAt,
                };
          for (const id of ids) {
            const closed = await store.get("service", id, { open: false });
            expect(shape(closed)).toEqual(
              shape(await store.get("service", id)),
            );
            // The body as stored is still a JSON value.
            expect(JSON.parse(JSON.stringify(closed?.doc))).toEqual(
              closed?.doc,
            );
          }
          expect(
            await store.get("service", "absent", { open: false }),
          ).toBeUndefined();
          // Explicitly opened is the default read.
          expect(await store.get("service", "c2", { open: true })).toEqual(
            await store.get("service", "c2"),
          );
          let cursor: string | undefined;
          let closedCursor: string | undefined;
          for (let pages = 0; pages < 10; pages++) {
            const opened = await store.list("service", {
              limit: 2,
              ...(cursor === undefined ? {} : { cursor }),
            });
            const closed = await store.list(
              "service",
              {
                limit: 2,
                ...(closedCursor === undefined ? {} : { cursor: closedCursor }),
              },
              { open: false },
            );
            expect(closed.items.map(shape)).toEqual(opened.items.map(shape));
            expect(closed.next === undefined).toBe(opened.next === undefined);
            if (opened.next === undefined) break;
            cursor = opened.next;
            closedCursor = closed.next;
          }
        });
      });
    });

    describe("pages", () => {
      test("an empty kind is one empty page with no next", async () => {
        await withStore(factory, async (store) => {
          const page = await store.list("service", { limit: 10 });
          expect(page.items).toEqual([]);
          expect(page.next).toBeUndefined();
        });
      });

      for (const sort of ["id", "updatedAt"] as const) {
        for (const direction of ["asc", "desc"] as const) {
          test(`walks every document once, by ${sort} ${direction}, the last page without a next`, async () => {
            await withStore(factory, async (store) => {
              const ids = Array.from(
                { length: 23 },
                (_, at) => `s${String(at).padStart(2, "0")}`,
              );
              for (const id of [...ids].reverse()) {
                await store.put("service", id, { id }, null);
              }
              await store.put("group", "s99", {}, null);
              const seen = await walk(store, { limit: 5, sort, direction });
              expect(seen.map((doc) => doc.id).sort()).toEqual(ids);
              const keys = seen.map(
                (doc) =>
                  [sort === "id" ? doc.id : doc.updatedAt, doc.id] as const,
              );
              const ordered = [...keys].sort((a, b) =>
                a[0] < b[0]
                  ? -1
                  : a[0] > b[0]
                    ? 1
                    : a[1] < b[1]
                      ? -1
                      : a[1] > b[1]
                        ? 1
                        : 0,
              );
              if (direction === "desc") ordered.reverse();
              expect(keys).toEqual(ordered);
              const exact = await store.list("service", {
                limit: 23,
                sort,
                direction,
              });
              expect(exact.items).toHaveLength(23);
              expect(exact.next).toBeUndefined();
            });
          });
        }
      }

      test("a prefix narrows the walk", async () => {
        await withStore(factory, async (store) => {
          for (const id of ["a1", "a2", "b1", "a3", "ab"]) {
            await store.put("service", id, {}, null);
          }
          const seen = await walk(store, { limit: 2, prefix: "a" });
          expect(seen.map((doc) => doc.id)).toEqual(["a1", "a2", "a3", "ab"]);
        });
      });

      test("stays exact while documents arrive between pages", async () => {
        await withStore(factory, async (store) => {
          const ids = Array.from(
            { length: 20 },
            (_, at) => `m${String(at * 2).padStart(3, "0")}`,
          );
          for (const id of ids) await store.put("service", id, {}, null);
          let added = 0;
          const seen = await walk(store, { limit: 4 }, async () => {
            added += 1;
            // Before the walk's position and after it.
            await store.put("service", `a${added}`, {}, null);
            await store.put("service", `z${added}`, {}, null);
          });
          const walked = seen.map((doc) => doc.id);
          expect(new Set(walked).size).toBe(walked.length);
          for (const id of ids) expect(walked).toContain(id);
          expect(walked.filter((id) => id.startsWith("a"))).toEqual([]);
        });
      });

      test("a cursor is bound to its walk: another sort, direction, prefix or kind refuses it", async () => {
        await withStore(factory, async (store) => {
          for (let at = 0; at < 4; at++)
            await store.put("service", `c${at}`, {}, null);
          const { next } = await store.list("service", { limit: 2 });
          expect(next).toBeDefined();
          expect(
            (await store.list("service", { limit: 2, cursor: next })).items,
          ).toHaveLength(2);
          for (const query of [
            { sort: "updatedAt" as const },
            { direction: "desc" as const },
            { prefix: "c" },
          ]) {
            expect(
              await rejects(() =>
                store.list("service", { limit: 2, cursor: next, ...query }),
              ),
            ).toBe(true);
          }
          expect(
            await rejects(() =>
              store.list("group", { limit: 2, cursor: next }),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.list("service", { limit: 2, cursor: "garbage" }),
            ),
          ).toBe(true);
        });
      });
    });

    describe("policy versions", () => {
      test("append moves the head by compare-and-set, numbered without holes", async () => {
        await withStore(factory, async (store) => {
          expect(await store.get("policy", "p")).toBeUndefined();
          expect(
            await store.appendVersion(
              "p",
              {
                id: "v1",
                policy: { mode: "dryRun" },
                createdBy: "ann",
                message: "first",
              },
              null,
            ),
          ).toMatchObject({ ok: true });
          expect((await store.get("policy", "p"))?.doc).toEqual({
            head: "v1",
            number: 1,
          });
          // A stale head, a head on a fresh policy, and a reused id: refused, with the head as it is.
          expect(
            await store.appendVersion("p", { id: "v2", policy: {} }, null),
          ).toEqual({ ok: false, head: "v1" });
          expect(
            await store.appendVersion("p", { id: "v2", policy: {} }, "v0"),
          ).toEqual({ ok: false, head: "v1" });
          expect(
            await store.appendVersion("p", { id: "v1", policy: {} }, "v1"),
          ).toEqual({ ok: false, head: "v1" });
          expect(
            await store.appendVersion("q", { id: "v1", policy: {} }, "v1"),
          ).toEqual({ ok: false, head: null });
          expect(
            await store.appendVersion(
              "p",
              {
                id: "v2",
                policy: { mode: "enforce" },
                createdAt: 1_790_000_000_000,
              },
              "v1",
            ),
          ).toMatchObject({ ok: true });
          expect(await store.get("policy", "p")).toMatchObject({
            revision: 2,
            doc: { head: "v2", number: 2 },
          });
          expect(await store.getVersion("p", "v1")).toMatchObject({
            policyId: "p",
            id: "v1",
            number: 1,
            policy: { mode: "dryRun" },
            createdBy: "ann",
            message: "first",
          });
          expect(await store.getVersion("p", "v2")).toMatchObject({
            number: 2,
            createdAt: 1_790_000_000_000,
            createdBy: undefined,
          });
          expect(await store.getVersion("p", "v9")).toBeUndefined();
          expect(await store.getVersion("q", "v1")).toBeUndefined();
        });
      });

      test("lists versions by number, newest first on desc, page by page", async () => {
        await withStore(factory, async (store) => {
          let head: string | null = null;
          for (let at = 1; at <= 7; at++) {
            expect(
              (
                await store.appendVersion(
                  "p",
                  { id: `v${at}`, policy: { at } },
                  head,
                )
              ).ok,
            ).toBe(true);
            head = `v${at}`;
          }
          for (const direction of ["asc", "desc"] as const) {
            const numbers: number[] = [];
            let cursor: string | undefined;
            for (;;) {
              const page = await store.listVersions("p", {
                limit: 3,
                direction,
                cursor,
              });
              numbers.push(...page.items.map((v) => v.number));
              if (page.next === undefined) break;
              cursor = page.next;
            }
            const expected = [1, 2, 3, 4, 5, 6, 7];
            expect(numbers).toEqual(
              direction === "asc" ? expected : expected.reverse(),
            );
          }
          const first = await store.listVersions("p", { limit: 3 });
          expect(
            await rejects(() =>
              store.listVersions("q", { limit: 3, cursor: first.next }),
            ),
          ).toBe(true);
          expect(
            (await store.listVersions("none", { limit: 3 })).items,
          ).toEqual([]);
        });
      });

      test(`racing publishers never fork the head (${raceSize} rounds)`, async () => {
        await withStore(factory, async (store) => {
          await store.appendVersion("p", { id: "v0", policy: {} }, null);
          let head: string | null = "v0";
          for (let round = 1; round <= raceSize; round++) {
            const results = await Promise.all(
              Array.from(
                { length: 4 },
                async (_, side) =>
                  await store.appendVersion(
                    "p",
                    { id: `r${round}-${side}`, policy: { side } },
                    head,
                  ),
              ),
            );
            const winners = results.filter((result) => result.ok);
            expect(winners).toHaveLength(1);
            head = headOf(await store.get("policy", "p"));
          }
          const all = await store.listVersions("p", { limit: 1_000 });
          expect(all.items.map((v) => v.number)).toEqual(
            Array.from({ length: raceSize + 1 }, (_, at) => at + 1),
          );
        });
      });
    });

    describe("signed bundles", () => {
      test("stored by compare-and-set on the version, each higher than the last", async () => {
        await withStore(factory, async (store) => {
          expect(await store.getBundle("svc")).toBeUndefined();
          expect(
            await store.putBundle(
              "svc",
              { version: 1, bundle: { v: 1 } },
              null,
            ),
          ).toMatchObject({ ok: true });
          // A stale expected version, a fresh service's null, and a version
          // no higher than the stored one: refused, with the stored version.
          expect(
            await store.putBundle("svc", { version: 2, bundle: {} }, null),
          ).toEqual({ ok: false, version: 1 });
          expect(
            await store.putBundle("svc", { version: 3, bundle: {} }, 2),
          ).toEqual({ ok: false, version: 1 });
          expect(
            await store.putBundle("svc", { version: 1, bundle: {} }, 1),
          ).toEqual({ ok: false, version: 1 });
          expect(
            await store.putBundle("svc", { version: 5, bundle: { v: 5 } }, 1),
          ).toMatchObject({ ok: true });
          expect(await store.getBundle("svc")).toMatchObject({
            serviceId: "svc",
            version: 5,
            etag: '"5"',
            bundle: { v: 5 },
          });
          // Services are apart.
          expect(await store.getBundle("other")).toBeUndefined();
          expect(
            await rejects(() =>
              store.putBundle("svc", { version: 0, bundle: {} }, 5),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.putBundle(
                "svc",
                { version: 6, bundle: wrongInput(undefined) },
                5,
              ),
            ),
          ).toBe(true);
        });
      });

      test("a conditional read answers not-modified for its own entity tag", async () => {
        await withStore(factory, async (store) => {
          await store.putBundle("svc", { version: 7, bundle: { a: 1 } }, null);
          expect(await store.getBundle("svc", '"7"')).toBe("not-modified");
          expect(await store.getBundle("svc", '"6"')).toMatchObject({
            version: 7,
          });
          expect(await store.getBundle("none", '"7"')).toBeUndefined();
        });
      });

      test(`racing compilers never both win (${raceSize} rounds)`, async () => {
        await withStore(factory, async (store) => {
          let version: number | null = null;
          for (let round = 1; round <= raceSize; round++) {
            const results = await Promise.all(
              Array.from(
                { length: 4 },
                async (_, side) =>
                  await store.putBundle(
                    "race",
                    { version: round * 10 + side, bundle: { side } },
                    version,
                  ),
              ),
            );
            expect(results.filter((result) => result.ok)).toHaveLength(1);
            const stored = await store.getBundle("race");
            version =
              stored === undefined || stored === "not-modified"
                ? null
                : stored.version;
          }
        });
      });
    });

    describe("bans", () => {
      test("writes one record per scope and subject, merging an active one", async () => {
        await withStore(factory, async (store) => {
          const later = Date.now() + 3_600_000;
          const first = await store.upsertBan(
            banInput("203.0.113.1", { expiresAt: later }),
          );
          expect(first).toMatchObject({
            id: banId("global", { type: "ip", value: "203.0.113.1" }),
            count: 1,
            revision: 1,
            liftedAt: null,
            source: "auto",
          });
          expect(await store.getBan(first.id)).toEqual(first);
          // A manual record's description wins; the later expiry, "until lifted" and ban win.
          const merged = await store.upsertBan(
            banInput("203.0.113.1", {
              source: "manual",
              reason: "operator",
              createdBy: "alice",
              action: "challenge",
              expiresAt: later - 1_000,
            }),
          );
          expect(merged).toMatchObject({
            id: first.id,
            count: 2,
            revision: 2,
            source: "manual",
            reason: "operator",
            createdBy: "alice",
            action: "ban",
            expiresAt: later,
            createdAt: first.createdAt,
          });
          const forever = await store.upsertBan(
            banInput("203.0.113.1", { reason: "zzz", expiresAt: null }),
          );
          expect(forever).toMatchObject({
            expiresAt: null,
            source: "manual",
            reason: "operator",
            count: 3,
          });
          // Another scope is another ban.
          const group = await store.upsertBan(
            banInput("203.0.113.1", { scope: "group:payments" }),
          );
          expect(group.id).not.toBe(first.id);
          expect(group.count).toBe(1);
          expect(
            await rejects(() =>
              store.upsertBan(wrongInput({ ...banInput("x"), action: "drop" })),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.upsertBan({ ...banInput(""), reason: "r" }),
            ),
          ).toBe(true);
        });
      });

      test("a lift keeps the record as history; a ban written again starts over", async () => {
        await withStore(factory, async (store) => {
          const ban = await store.upsertBan(banInput("203.0.113.2"));
          expect(await store.liftBan(ban.id, "alice", 1_000)).toBe(true);
          expect(await store.liftBan(ban.id, "alice", 1_000)).toBe(false);
          expect(await store.liftBan("ban_none", "alice", 1_000)).toBe(false);
          const lifted = await store.getBan(ban.id);
          expect(lifted).toMatchObject({
            liftedAt: 1_000,
            liftedBy: "alice",
            revision: 2,
          });
          expect(
            (await store.listBans({ limit: 10, active: true })).items,
          ).toEqual([]);
          expect(
            (await store.listBans({ limit: 10, active: false })).items.map(
              (b) => b.id,
            ),
          ).toEqual([ban.id]);
          const again = await store.upsertBan(banInput("203.0.113.2"));
          expect(again).toMatchObject({
            liftedAt: null,
            count: 2,
            revision: 3,
          });
          // An expired ban is history too, and a write over it starts over.
          const gone = await store.upsertBan(
            banInput("203.0.113.3", { expiresAt: Date.now() - 1 }),
          );
          expect(
            (await store.listBans({ limit: 10, active: false })).items.map(
              (b) => b.id,
            ),
          ).toEqual([gone.id]);
          expect(await store.liftBan(gone.id, "alice", 1)).toBe(false);
          expect((await store.upsertBan(banInput("203.0.113.3"))).count).toBe(
            2,
          );
          expect(await rejects(() => store.liftBan(ban.id, "", 1))).toBe(true);
        });
      });

      test("lists by id a page at a time, by scope, the cursor bound to its filter; every write is a change", async () => {
        await withStore(factory, async (store) => {
          const { head } = await store.changesSince(0n, 1);
          const ids: string[] = [];
          for (let i = 1; i <= 5; i++) {
            ids.push(
              (
                await store.upsertBan(
                  banInput(`198.51.100.${i}`, {
                    scope: i % 2 === 0 ? "service:a" : "global",
                  }),
                )
              ).id,
            );
          }
          ids.sort();
          const first = await store.listBans({ limit: 2 });
          expect(first.items.map((b) => b.id)).toEqual(ids.slice(0, 2));
          const second = await store.listBans({
            limit: 2,
            cursor: first.next!,
          });
          expect(second.items.map((b) => b.id)).toEqual(ids.slice(2, 4));
          expect(
            await rejects(() =>
              store.listBans({ limit: 2, cursor: first.next!, active: true }),
            ),
          ).toBe(true);
          expect(
            (await store.listBans({ limit: 10, direction: "desc" })).items.map(
              (b) => b.id,
            ),
          ).toEqual([...ids].reverse());
          const scoped = await store.listBans({
            limit: 10,
            scopes: ["service:a"],
          });
          expect(scoped.items).toHaveLength(2);
          expect(scoped.items.every((b) => b.scope === "service:a")).toBe(true);
          await store.liftBan(ids[0]!, "alice", 5);
          const { changes } = await store.changesSince(head, 100);
          const bans = changes.filter((change) => change.kind === "ban");
          expect(bans).toHaveLength(6);
          expect(bans.at(-1)).toMatchObject({ id: ids[0], deleted: false });
        });
      });

      test(`racing writers of one ban lose no write (${raceSize} at once)`, async () => {
        await withStore(factory, async (store) => {
          const written = await Promise.all(
            Array.from({ length: raceSize }, () =>
              store.upsertBan(banInput("192.0.2.9")),
            ),
          );
          expect(
            written.map((ban) => ban.revision).sort((a, b) => a - b),
          ).toEqual(Array.from({ length: raceSize }, (_, at) => at + 1));
          expect((await store.getBan(written[0]!.id))?.count).toBe(raceSize);
        });
      });

      test("keeps a ban's country and ASN, the newest known, across merges and restarts", async () => {
        await withStore(factory, async (store) => {
          const first = await store.upsertBan(
            banInput("192.0.2.40", { country: "FR", asn: 64_500 }),
          );
          expect(first).toMatchObject({ country: "FR", asn: 64_500 });
          // A write that knows nothing keeps them; one that knows newer replaces them.
          expect(await store.upsertBan(banInput("192.0.2.40"))).toMatchObject({
            country: "FR",
            asn: 64_500,
          });
          expect(
            await store.upsertBan(banInput("192.0.2.40", { country: "DE" })),
          ).toMatchObject({ country: "DE", asn: 64_500 });
          expect(await store.getBan(first.id)).toMatchObject({
            country: "DE",
            asn: 64_500,
          });
          expect(
            await rejects(() =>
              store.upsertBan(banInput("192.0.2.41", { country: "fr" })),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.upsertBan(banInput("192.0.2.41", { asn: -1 })),
            ),
          ).toBe(true);
        });
      });

      test("keeps the ladder's highest step while a ban is in force, and starts again after it", async () => {
        await withStore(factory, async (store) => {
          const later = Date.now() + 3_600_000;
          const first = await store.upsertBan(
            banInput("192.0.2.60", {
              rule: "ladder",
              step: 2,
              expiresAt: later,
            }),
          );
          expect(first.step).toBe(2);
          expect(
            (
              await store.upsertBan(
                banInput("192.0.2.60", {
                  rule: "ladder",
                  step: 1,
                  expiresAt: later,
                }),
              )
            ).step,
          ).toBe(2);
          expect(
            (
              await store.upsertBan(
                banInput("192.0.2.60", {
                  rule: "ladder",
                  step: 3,
                  expiresAt: later,
                }),
              )
            ).step,
          ).toBe(3);
          await store.liftBan(first.id, "alice", Date.now());
          expect(
            (
              await store.upsertBan(
                banInput("192.0.2.60", {
                  rule: "ladder",
                  step: 1,
                  expiresAt: later,
                }),
              )
            ).step,
          ).toBe(1);
          for (const step of [0, 101, 1.5]) {
            expect(
              await rejects(() =>
                store.upsertBan(banInput("192.0.2.61", { step })),
              ),
            ).toBe(true);
          }
        });
      });

      test("keeps the route profiles a CAPTCHA ban asks on: read back sorted, the union on a merge, none once a record names none", async () => {
        await withStore(factory, async (store) => {
          const later = Date.now() + 3_600_000;
          const captcha = (profiles?: readonly string[]) =>
            banInput("192.0.2.62", {
              action: "captcha",
              rule: "counted:captcha:login:address",
              expiresAt: later,
              ...(profiles === undefined ? {} : { profiles }),
            });
          const first = await store.upsertBan(
            captcha(["otp", "login", "login"]),
          );
          expect(first.profiles).toEqual(["login", "otp"]);
          expect((await store.getBan(first.id))?.profiles).toEqual([
            "login",
            "otp",
          ]);
          const listed = await store.listBans({ limit: 10 });
          expect(
            listed.items.find((ban) => ban.id === first.id)?.profiles,
          ).toEqual(["login", "otp"]);
          // A merge keeps the union, sorted.
          expect((await store.upsertBan(captcha(["reset"]))).profiles).toEqual([
            "login",
            "otp",
            "reset",
          ]);
          // A record naming none asks on every request, and absorbs later ones.
          const everywhere = await store.upsertBan(captcha());
          expect(everywhere.profiles).toBeUndefined();
          expect(
            (await store.upsertBan(captcha(["login"]))).profiles,
          ).toBeUndefined();
          expect((await store.getBan(first.id))?.profiles).toBeUndefined();
          // Once lifted, a new ban starts with its own.
          await store.liftBan(first.id, "alice", Date.now());
          expect((await store.upsertBan(captcha(["login"]))).profiles).toEqual([
            "login",
          ]);
          for (const profiles of [
            [],
            [""],
            ["x".repeat(201)],
            Array.from({ length: 17 }, (_, at) => `p${at}`),
            "login",
            [1],
          ]) {
            expect(
              await rejects(() =>
                store.upsertBan(
                  banInput("192.0.2.63", {
                    action: "captcha",
                    profiles: wrongInput(profiles),
                  }),
                ),
              ),
            ).toBe(true);
          }
        });
      });

      test("merges a CAPTCHA ban's profiles the same in any order", async () => {
        await withStore(factory, async (store) => {
          const later = Date.now() + 3_600_000;
          const records: readonly Partial<BanInputRecord>[] = [
            { action: "captcha", profiles: ["login"], reason: "a" },
            { action: "captcha", profiles: ["otp", "reset"], reason: "b" },
            { action: "captcha", profiles: ["login", "signup"], reason: "c" },
          ];
          const orders = [
            [0, 1, 2],
            [0, 2, 1],
            [1, 0, 2],
            [1, 2, 0],
            [2, 0, 1],
            [2, 1, 0],
          ];
          const ends: (readonly string[] | undefined)[] = [];
          const reasons: string[] = [];
          for (const [n, order] of orders.entries()) {
            let last: Awaited<ReturnType<typeof store.upsertBan>> | undefined;
            for (const at of order) {
              last = await store.upsertBan(
                banInput(`192.0.2.${80 + n}`, {
                  ...records[at],
                  expiresAt: later,
                }),
              );
            }
            ends.push(last?.profiles);
            reasons.push(last?.reason ?? "");
          }
          for (const end of ends) {
            expect(end).toEqual(["login", "otp", "reset", "signup"]);
          }
          // The profiles never decide which record's description wins.
          expect(new Set(reasons).size).toBe(1);
          // With a record naming none among them, every order names none.
          for (const [n, order] of orders.entries()) {
            const withNone = [
              records[0],
              { action: "captcha" as const, reason: "d" },
              records[2],
            ];
            let last: Awaited<ReturnType<typeof store.upsertBan>> | undefined;
            for (const at of order) {
              last = await store.upsertBan(
                banInput(`192.0.2.${90 + n}`, {
                  ...withNone[at],
                  expiresAt: later,
                }),
              );
            }
            expect(last?.profiles).toBeUndefined();
          }
        });
      });

      test("purges the bans of a source that ended before a time, oldest end first, each a deleted change", async () => {
        await withStore(factory, async (store) => {
          const now = Date.now();
          const day = 86_400_000;
          const old = await store.upsertBan(
            banInput("192.0.2.70", { expiresAt: now - 40 * day }),
          );
          const older = await store.upsertBan(
            banInput("192.0.2.71", { expiresAt: now - 50 * day }),
          );
          const recent = await store.upsertBan(
            banInput("192.0.2.72", { expiresAt: now - 1 * day }),
          );
          const live = await store.upsertBan(
            banInput("192.0.2.73", { expiresAt: null }),
          );
          const manual = await store.upsertBan(
            banInput("192.0.2.74", {
              source: "manual",
              expiresAt: now - 60 * day,
            }),
          );
          const lifted = await store.upsertBan(
            banInput("192.0.2.75", { expiresAt: null }),
          );
          await store.liftBan(lifted.id, "alice", now - 45 * day);
          const { head } = await store.changesSince(0n, 1);
          const before = now - 30 * day;
          expect(
            await store.purgeBans({ source: "auto", before, limit: 2 }),
          ).toBe(2);
          // Oldest end first: the 50-day one and the lifted 45-day one.
          expect(await store.getBan(older.id)).toBeUndefined();
          expect(await store.getBan(lifted.id)).toBeUndefined();
          expect(await store.getBan(old.id)).toBeDefined();
          expect(
            await store.purgeBans({ source: "auto", before, limit: 10 }),
          ).toBe(1);
          expect(await store.getBan(old.id)).toBeUndefined();
          for (const kept of [recent, live, manual]) {
            expect(await store.getBan(kept.id)).toBeDefined();
          }
          const { changes } = await store.changesSince(head, 100);
          expect(
            changes
              .filter((change) => change.kind === "ban")
              .map((change) => [change.id, change.deleted]),
          ).toEqual([
            [older.id, true],
            [lifted.id, true],
            [old.id, true],
          ]);
          for (const bad of [
            { source: "feed", before, limit: 1 },
            { source: "auto", before, limit: 0 },
            { source: "auto", before: 1.5, limit: 1 },
          ]) {
            expect(await rejects(() => store.purgeBans(wrongInput(bad)))).toBe(
              true,
            );
          }
        });
      });

      test("filters by kind, source, rule and subject values, and sorts by created or expiry, a page at a time", async () => {
        await withStore(factory, async (store) => {
          const hour = 3_600_000;
          const base = Date.now();
          const key = "0123456789abcdef0123456789abcdef";
          const written = [
            await store.upsertBan(
              banInput("198.51.100.7", { expiresAt: base + 3 * hour }),
            ),
            await store.upsertBan(
              banInput("198.51.100.0/24", {
                subject: { type: "cidr", value: "198.51.100.0/24" },
                source: "manual",
                rule: undefined,
                expiresAt: null,
              }),
            ),
            await store.upsertBan(
              banInput("u", {
                subject: { type: "user", value: key },
                rule: "counted:other",
                expiresAt: base + hour,
              }),
            ),
            await store.upsertBan(
              banInput("203.0.113.70", { expiresAt: base + 2 * hour }),
            ),
          ];
          const ids = (page: { items: readonly { id: string }[] }) =>
            page.items.map((b) => b.id);
          expect(ids(await store.listBans({ limit: 10, kind: "ip" }))).toEqual(
            [written[0]!.id, written[3]!.id].sort(),
          );
          expect(
            ids(await store.listBans({ limit: 10, source: "manual" })),
          ).toEqual([written[1]!.id]);
          expect(
            ids(await store.listBans({ limit: 10, rule: "counted:other" })),
          ).toEqual([written[2]!.id]);
          // A search names the values: an address and a range that holds it.
          expect(
            ids(
              await store.listBans({
                limit: 10,
                values: ["198.51.100.7", "198.51.100.0/24", "198.51.100.0/23"],
              }),
            ),
          ).toEqual([written[0]!.id, written[1]!.id].sort());
          expect(
            ids(await store.listBans({ limit: 10, values: [key] })),
          ).toEqual([written[2]!.id]);
          // By expiry: the soonest first, a permanent one last; walked 2 at a time.
          const byExpiry: string[] = [];
          let cursor: string | undefined;
          do {
            const page = await store.listBans({
              limit: 2,
              sort: "expires",
              ...(cursor === undefined ? {} : { cursor }),
            });
            byExpiry.push(...ids(page));
            cursor = page.next;
          } while (cursor !== undefined);
          expect(byExpiry).toEqual([
            written[2]!.id,
            written[3]!.id,
            written[0]!.id,
            written[1]!.id,
          ]);
          const descending = await store.listBans({
            limit: 10,
            sort: "expires",
            direction: "desc",
          });
          expect(ids(descending)).toEqual([...byExpiry].reverse());
          // By created: in write order (ties broken by id), stable across pages.
          const byCreated: string[] = [];
          cursor = undefined;
          do {
            const page = await store.listBans({
              limit: 3,
              sort: "created",
              ...(cursor === undefined ? {} : { cursor }),
            });
            byCreated.push(...ids(page));
            cursor = page.next;
          } while (cursor !== undefined);
          expect(new Set(byCreated)).toEqual(new Set(written.map((b) => b.id)));
          expect(byCreated).toHaveLength(4);
          const created = await Promise.all(
            byCreated.map(async (id) => (await store.getBan(id))!.createdAt),
          );
          expect(created).toEqual([...created].sort((a, b) => a - b));
          // A cursor is bound to its filter and its order.
          const first = await store.listBans({ limit: 1, sort: "created" });
          expect(
            await rejects(() =>
              store.listBans({
                limit: 1,
                sort: "expires",
                cursor: first.next!,
              }),
            ),
          ).toBe(true);
          expect(
            await rejects(() =>
              store.listBans({
                limit: 1,
                sort: "created",
                kind: "ip",
                cursor: first.next!,
              }),
            ),
          ).toBe(true);
          // Malformed filters are refused.
          for (const bad of [
            { kind: "address" },
            { source: "feed" },
            { rule: "" },
            { values: [] },
            { sort: "hits" },
          ]) {
            expect(
              await rejects(() =>
                store.listBans(wrongInput({ limit: 1, ...bad })),
              ),
            ).toBe(true);
          }
        });
      });
    });

    describe("counters and claims (control-plane state shared by instances)", () => {
      test("counts up to an expiry, starts again after it, and resets", async () => {
        await withStore(factory, async (store) => {
          expect(await store.getCounter("failures")).toBeUndefined();
          expect((await store.incrementCounter("failures", 60_000)).count).toBe(
            1,
          );
          expect((await store.incrementCounter("failures", 60_000)).count).toBe(
            2,
          );
          const third = await store.incrementCounter("failures", 60_000);
          expect(third.count).toBe(3);
          expect(third.expiresAt).toBeGreaterThan(Date.now() - 1_000);
          expect(await store.getCounter("failures")).toEqual(third);
          // Keys are apart.
          expect((await store.incrementCounter("other", 60_000)).count).toBe(1);
          await store.resetCounter("failures");
          expect(await store.getCounter("failures")).toBeUndefined();
          await store.resetCounter("never-set");
          // Expired: gone to a read, and the next increment starts at 1.
          await store.incrementCounter("short", 1);
          await store.incrementCounter("short", 1);
          await Bun.sleep(20);
          expect(await store.getCounter("short")).toBeUndefined();
          expect((await store.incrementCounter("short", 60_000)).count).toBe(1);
          expect(await rejects(() => store.incrementCounter("", 1_000))).toBe(
            true,
          );
          expect(await rejects(() => store.incrementCounter("k", 0))).toBe(
            true,
          );
        });
      });

      test("a claim goes to the first caller until it expires", async () => {
        await withStore(factory, async (store) => {
          expect(await store.claimKey("code:1", 60_000)).toBe(true);
          expect(await store.claimKey("code:1", 60_000)).toBe(false);
          expect(await store.claimKey("code:2", 60_000)).toBe(true);
          expect(await store.claimKey("brief", 1)).toBe(true);
          await Bun.sleep(20);
          expect(await store.claimKey("brief", 60_000)).toBe(true);
          expect(await store.claimKey("brief", 60_000)).toBe(false);
          await store.resetCounter("code:1");
          expect(await store.claimKey("code:1", 60_000)).toBe(true);
        });
      });

      test(`racing increments never lose one, and racing claims have one winner (${raceSize} at once)`, async () => {
        await withStore(factory, async (store) => {
          const counts = await Promise.all(
            Array.from({ length: raceSize }, () =>
              store.incrementCounter("race", 60_000),
            ),
          );
          expect(
            counts.map((value) => value.count).sort((a, b) => a - b),
          ).toEqual(Array.from({ length: raceSize }, (_, at) => at + 1));
          const claims = await Promise.all(
            Array.from({ length: raceSize }, () =>
              store.claimKey("race-claim", 60_000),
            ),
          );
          expect(claims.filter(Boolean)).toHaveLength(1);
        });
      });
    });

    describe("the audit chain", () => {
      test("appends only on the head named, numbered without holes, the head kept", async () => {
        await withStore(factory, async (store) => {
          expect(await store.getAuditHead()).toBeNull();
          const first = auditInput(AUDIT_GENESIS_HASH, 1);
          expect(await store.appendAudit(first, null)).toMatchObject({
            ok: true,
            n: 1,
          });
          // A stale head, an empty chain's null on a chain that has one: refused, with the head.
          const second = auditInput(first.hash, 2);
          expect(
            await store.appendAudit(auditInput(AUDIT_GENESIS_HASH, 9), null),
          ).toEqual({
            ok: false,
            head: { n: 1, hash: first.hash },
          });
          expect(await store.appendAudit(second, first.hash)).toMatchObject({
            ok: true,
            n: 2,
          });
          expect(await store.getAuditHead()).toEqual({
            n: 2,
            hash: second.hash,
          });
          // An entry whose prevHash is not the head named is a caller's bug.
          expect(
            await rejects(() =>
              store.appendAudit(auditInput(first.hash, 3), second.hash),
            ),
          ).toBe(true);
          const { items } = await store.listAudit({ limit: 10 });
          expect(
            items.map((entry) => [entry.n, entry.prevHash, entry.hash]),
          ).toEqual([
            [1, AUDIT_GENESIS_HASH, first.hash],
            [2, first.hash, second.hash],
          ]);
          expect(items[1]).toMatchObject({
            actor: "op_2",
            action: "service.put",
            scope: "service:s2",
            entry: { k: 2 },
          });
        });
      });

      test("lists a target's entries by its target, the cursor bound to it", async () => {
        await withStore(factory, async (store) => {
          let head: string | null = null;
          const targets = ["ban:b1", "ban:b2", "ban:b1", "", "ban:b1"];
          for (let k = 1; k <= targets.length; k++) {
            const [kind, id] = targets[k - 1]!.split(":");
            const input = auditInput(head ?? AUDIT_GENESIS_HASH, k);
            const entry =
              id === undefined
                ? { k }
                : { k, target: { kind: kind!, id, revision: k } };
            expect(
              await store.appendAudit({ ...input, entry }, head),
            ).toMatchObject({ ok: true });
            head = input.hash;
          }
          const first = await store.listAudit({ limit: 2, target: "ban:b1" });
          expect(first.items.map((entry) => entry.n)).toEqual([1, 3]);
          const rest = await store.listAudit({
            limit: 2,
            target: "ban:b1",
            cursor: first.next!,
          });
          expect(rest.items.map((entry) => entry.n)).toEqual([5]);
          expect(
            (
              await store.listAudit({
                limit: 10,
                target: "ban:b1",
                direction: "desc",
              })
            ).items.map((entry) => entry.n),
          ).toEqual([5, 3, 1]);
          expect(
            (await store.listAudit({ limit: 10, target: "ban:b2" })).items.map(
              (entry) => entry.n,
            ),
          ).toEqual([2]);
          expect(
            await rejects(() =>
              store.listAudit({ limit: 2, cursor: first.next! }),
            ),
          ).toBe(true);
          expect(
            await rejects(() => store.listAudit({ limit: 2, target: "" })),
          ).toBe(true);
        });
      });

      test("lists a real actor's entries by its id, reports it on each record, the cursor bound to it", async () => {
        await withStore(factory, async (store) => {
          let head: string | null = null;
          // The real actor behind the operator, as the control plane records it.
          const reals = ["op_x", "", "op_x", "op_y", "op_x"];
          for (let k = 1; k <= reals.length; k++) {
            const input = auditInput(head ?? AUDIT_GENESIS_HASH, k);
            const real = reals[k - 1]!;
            const entry =
              real === ""
                ? { k, actor: { id: `op_${k}`, kind: "operator" } }
                : {
                    k,
                    actor: {
                      id: `op_${k}`,
                      kind: "operator",
                      realActor: { id: real, name: "Real" },
                    },
                  };
            expect(
              await store.appendAudit({ ...input, entry }, head),
            ).toMatchObject({ ok: true });
            head = input.hash;
          }
          const all = await store.listAudit({ limit: 10 });
          for (const record of all.items) {
            // A store may leave it out (it then cannot filter); one that keeps it keeps it right.
            if (record.realActor !== undefined) {
              expect(record.realActor).toBe(reals[record.n - 1]!);
            }
          }
          const first = await store.listAudit({ limit: 2, realActor: "op_x" });
          expect(first.items.map((entry) => entry.n)).toEqual([1, 3]);
          const rest = await store.listAudit({
            limit: 2,
            realActor: "op_x",
            cursor: first.next!,
          });
          expect(rest.items.map((entry) => entry.n)).toEqual([5]);
          expect(
            (await store.listAudit({ limit: 10, realActor: "op_y" })).items.map(
              (entry) => entry.n,
            ),
          ).toEqual([4]);
          // The operator's own id is not a real actor.
          expect(
            (await store.listAudit({ limit: 10, realActor: "op_2" })).items,
          ).toEqual([]);
          expect(
            await rejects(() =>
              store.listAudit({ limit: 2, cursor: first.next! }),
            ),
          ).toBe(true);
          expect(
            await rejects(() => store.listAudit({ limit: 2, realActor: "" })),
          ).toBe(true);
        });
      });

      test(`racing appenders never fork it (${raceSize} rounds)`, async () => {
        await withStore(factory, async (store) => {
          let head: string | null = null;
          for (let round = 1; round <= raceSize; round++) {
            const results = await Promise.all(
              Array.from(
                { length: 4 },
                async (_, side) =>
                  await store.appendAudit(
                    auditInput(head ?? AUDIT_GENESIS_HASH, round * 10 + side),
                    head,
                  ),
              ),
            );
            expect(results.filter((result) => result.ok)).toHaveLength(1);
            head = (await store.getAuditHead())!.hash;
          }
          const { items } = await store.listAudit({ limit: 1_000 });
          expect(items.map((entry) => entry.n)).toEqual(
            Array.from({ length: raceSize }, (_, at) => at + 1),
          );
          expect(
            items.every(
              (entry, at) => at === 0 || entry.prevHash === items[at - 1]!.hash,
            ),
          ).toBe(true);
        });
      });

      test(`appending at the head never loses: ${raceSize} rounds of 4 racing appends all land, in one line (#846)`, async () => {
        await withStore(factory, async (store) => {
          const seen: (string | null)[] = [];
          let k = 0;
          const append = async () =>
            await store.appendAuditAtHead((head) => {
              seen.push(head?.hash ?? null);
              return auditInput(head?.hash ?? AUDIT_GENESIS_HASH, ++k);
            });
          for (let round = 0; round < raceSize; round++) {
            const results = await Promise.all(
              Array.from({ length: 4 }, async () => await append()),
            );
            // Every one landed, each on the head its transaction read.
            expect(results).toHaveLength(4);
            for (const result of results) {
              expect(result.entry.prevHash).not.toBe(result.entry.hash);
            }
          }
          const total = raceSize * 4;
          const { items } = await store.listAudit({ limit: total + 10 });
          expect(items.map((entry) => entry.n)).toEqual(
            Array.from({ length: total }, (_, at) => at + 1),
          );
          expect(
            items.every(
              (entry, at) =>
                entry.prevHash ===
                (at === 0 ? AUDIT_GENESIS_HASH : items[at - 1]!.hash),
            ),
          ).toBe(true);
          expect(await store.getAuditHead()).toEqual({
            n: total,
            hash: items.at(-1)!.hash,
          });
          // `make` ran once per append (no retry needed, none made).
          expect(seen).toHaveLength(total);
        });
      });

      test("appending at the head refuses an entry not built on the head it was given, and writes nothing", async () => {
        await withStore(factory, async (store) => {
          const first = await store.appendAuditAtHead((head) =>
            auditInput(head?.hash ?? AUDIT_GENESIS_HASH, 1),
          );
          expect(first.n).toBe(1);
          expect(
            await rejects(() =>
              store.appendAuditAtHead(() => auditInput(AUDIT_GENESIS_HASH, 2)),
            ),
          ).toBe(true);
          expect(await store.getAuditHead()).toEqual({
            n: 1,
            hash: first.entry.hash,
          });
          // And it mixes with the compare-and-set append.
          const third = auditInput(first.entry.hash, 3);
          expect(
            await store.appendAudit(third, first.entry.hash),
          ).toMatchObject({ ok: true, n: 2 });
          const fourth = await store.appendAuditAtHead((head) =>
            auditInput(head!.hash, 4),
          );
          expect([fourth.n, fourth.entry.prevHash]).toEqual([
            2 + 1,
            third.hash,
          ]);
        });
      });

      test("filters, pages both ways with a cursor bound to its filter, and purges only the oldest", async () => {
        await withStore(factory, async (store) => {
          let prev = AUDIT_GENESIS_HASH;
          let head: string | null = null;
          for (let i = 1; i <= 6; i++) {
            const input = auditInput(
              prev,
              i,
              i % 2 === 0 ? "op_even" : "op_odd",
            );
            await store.appendAudit(input, head);
            prev = input.hash;
            head = input.hash;
          }
          const evens = await store.listAudit({ limit: 2, actor: "op_even" });
          expect(evens.items.map((entry) => entry.n)).toEqual([2, 4]);
          const rest = await store.listAudit({
            limit: 2,
            actor: "op_even",
            cursor: evens.next!,
          });
          expect(rest.items.map((entry) => entry.n)).toEqual([6]);
          expect(rest.next).toBeUndefined();
          expect(
            await rejects(() =>
              store.listAudit({
                limit: 2,
                actor: "op_odd",
                cursor: evens.next!,
              }),
            ),
          ).toBe(true);
          expect(
            (await store.listAudit({ limit: 2, direction: "desc" })).items.map(
              (entry) => entry.n,
            ),
          ).toEqual([6, 5]);
          expect(
            (
              await store.listAudit({ limit: 10, since: 3_000, until: 5_000 })
            ).items.map((entry) => entry.n),
          ).toEqual([3, 4]);
          expect(
            (await store.listAudit({ limit: 10, fromN: 5 })).items.map(
              (entry) => entry.n,
            ),
          ).toEqual([5, 6]);
          // Any of several scopes (a group and what is under it), a cursor bound to the set.
          const some = await store.listAudit({
            limit: 1,
            scopes: ["service:s5", "service:s2", "service:s5"],
          });
          expect(some.items.map((entry) => entry.n)).toEqual([2]);
          expect(
            (
              await store.listAudit({
                limit: 1,
                scopes: ["service:s2", "service:s5"],
                cursor: some.next!,
              })
            ).items.map((entry) => entry.n),
          ).toEqual([5]);
          expect(
            await rejects(() =>
              store.listAudit({
                limit: 1,
                scopes: ["service:s2", "service:s6"],
                cursor: some.next!,
              }),
            ),
          ).toBe(true);
          expect(
            (await store.listAudit({ limit: 10, scopes: ["service:none"] }))
              .items,
          ).toEqual([]);
          expect(
            await rejects(() => store.listAudit({ limit: 10, scopes: [] })),
          ).toBe(true);
          expect(await store.deleteAuditBefore(3, 1)).toBe(1);
          expect(await store.deleteAuditBefore(3, 10)).toBe(1);
          expect(await store.deleteAuditBefore(3, 10)).toBe(0);
          expect(
            (await store.listAudit({ limit: 10 })).items.map(
              (entry) => entry.n,
            ),
          ).toEqual([3, 4, 5, 6]);
          expect((await store.getAuditHead())?.n).toBe(6);
        });
      });

      test("keeps checkpoints by number, the first for a number winning", async () => {
        await withStore(factory, async (store) => {
          const hash = "a".repeat(64);
          await store.appendCheckpoint({
            n: 5,
            hash,
            at: 1,
            keyId: "k",
            signature: "s1",
          });
          await store.appendCheckpoint({
            n: 5,
            hash,
            at: 2,
            keyId: "k",
            signature: "s2",
          });
          await store.appendCheckpoint({
            n: 2,
            hash,
            at: 3,
            keyId: "k",
            signature: "s3",
          });
          const page = await store.listCheckpoints({ limit: 1 });
          expect(page.items.map((cp) => [cp.n, cp.signature])).toEqual([
            [2, "s3"],
          ]);
          expect(
            (
              await store.listCheckpoints({ limit: 5, cursor: page.next! })
            ).items.map((cp) => [cp.n, cp.signature]),
          ).toEqual([[5, "s1"]]);
          expect(
            (
              await store.listCheckpoints({ limit: 5, direction: "desc" })
            ).items.map((cp) => cp.n),
          ).toEqual([5, 2]);
        });
      });
    });

    describe("the change feed", () => {
      test("every write, and only writes, in order and complete", async () => {
        await withStore(factory, async (store) => {
          const start = (await store.changesSince(0n, 1)).head;
          await store.put("service", "a", {}, null);
          await store.put("service", "a", {}, 1);
          await store.put("service", "a", {}, 1); // refused: no change
          await store.delete("service", "a", 9); // refused: no change
          await store.appendVersion("p", { id: "v1", policy: {} }, null);
          await store.appendVersion("p", { id: "v2", policy: {} }, "v0"); // refused
          await store.putBundle("s", { version: 3, bundle: {} }, null);
          await store.putBundle("s", { version: 4, bundle: {} }, null); // refused
          await store.appendAudit(auditInput(AUDIT_GENESIS_HASH, 1), null);
          await store.appendAudit(auditInput(AUDIT_GENESIS_HASH, 1), null); // refused
          // An agent's health is kept out of the feed: no row, however often written.
          let health = await store.put("agentHealth", "ag", { beats: 0 }, null);
          expect(health).toMatchObject({ ok: true, seq: 0n });
          for (let beat = 1; beat <= 10; beat++) {
            health = await store.put(
              "agentHealth",
              "ag",
              { beats: beat },
              beat,
            );
            expect(health.ok).toBe(true);
          }
          expect(await store.delete("agentHealth", "ag", 11)).toBe(true);
          // Nor are the operators' sessions and their setting.
          for (const kind of ["sessionPolicy", "operatorSession"] as const) {
            const id = `live:${kind}`;
            expect(await store.put(kind, id, { at: 1 }, null)).toMatchObject({
              ok: true,
              seq: 0n,
            });
            expect(await store.put(kind, id, { at: 2 }, null)).toMatchObject({
              ok: false,
            });
            expect(await store.put(kind, id, { at: 2 }, 1)).toMatchObject({
              ok: true,
              seq: 0n,
            });
            await store.put(kind, "ended:other", {}, null);
            expect(
              (await store.list(kind, { prefix: "live:", limit: 5 })).items.map(
                (doc) => [doc.id, doc.doc],
              ),
            ).toEqual([[id, { at: 2 }]]);
            expect(await store.delete(kind, id, 2)).toBe(true);
          }
          await store.delete("service", "a", 2);
          const { changes, head } = await store.changesSince(start, 100);
          expect(
            changes.map((c) => [c.kind, c.id, c.revision, c.deleted]),
          ).toEqual([
            ["service", "a", 1, false],
            ["service", "a", 2, false],
            ["policy", "p", 1, false],
            ["bundle", "s", 3, false],
            ["audit", "1", 1, false],
            ["service", "a", 2, true],
          ]);
          const seqs = changes.map((c) => c.seq);
          expect(seqs.every((seq, at) => at === 0 || seq > seqs[at - 1]!)).toBe(
            true,
          );
          expect(head).toBe(seqs.at(-1)!);
          // Paged by limit, it is the same feed.
          const first = await store.changesSince(start, 2);
          expect(first.changes).toEqual(changes.slice(0, 2));
          expect(
            (await store.changesSince(first.changes[1]!.seq, 10)).changes,
          ).toEqual(changes.slice(2));
          expect((await store.changesSince(head, 10)).changes).toEqual([]);
          expect(await rejects(() => store.changesSince(-1n, 10))).toBe(true);
          expect(await rejects(() => store.changesSince(0n, 0))).toBe(true);
        });
      });

      gated(capabilities.changeFeed === "push")(
        "pushes the head after a write",
        async () => {
          await withStore(factory, async (store) => {
            const heard: bigint[] = [];
            const stop = store.subscribe!(
              (head) => heard.push(head),
              () => undefined,
            );
            const written = await store.put("service", "a", {}, null);
            const seq = written.ok ? written.seq : 0n;
            // A head read as the subscription starts can arrive after the
            // write's own push, older than it: a follower reads the feed on
            // any push, so wait for one at or past the write, up to 3 s.
            const deadline = Date.now() + 3_000;
            while (
              !heard.some((head) => head >= seq) &&
              Date.now() < deadline
            ) {
              await Bun.sleep(10);
            }
            stop();
            expect(heard.length).toBeGreaterThan(0);
            expect(
              heard.reduce((a, b) => (b > a ? b : a)),
            ).toBeGreaterThanOrEqual(seq);
          });
        },
      );
    });

    gated(hasSync)(
      "syncSchema: a fresh schema has no drift, dry run or not",
      async () => {
        await withStore(factory, async (store) => {
          expect(await store.syncSchema!({ dryRun: true })).toEqual([]);
          expect(await store.syncSchema!()).toEqual([]);
        });
      },
    );

    if (capabilities.analytics) {
      analyticsConformance(async (body) => {
        await withStore(factory, body);
      });
    }

    if (capabilities.multiProcess) {
      test(
        "two processes racing the same document and head: no lost write, no fork (the audit chain too)",
        async () => {
          const harness = options.crossProcess;
          if (harness === undefined) {
            throw new Error(
              `${name} advertises multiProcess but the kit was given no crossProcess harness, so the claim is untested`,
            );
          }
          await withStore(factory, async (store) => {
            const job = { docId: "xp", policyId: "xp", count: raceSize };
            const worker = await startWorker(
              {
                module: harness.module,
                ...(harness.export === undefined
                  ? {}
                  : { export: harness.export }),
                options: childOptions(harness.options(store)),
                ...job,
                side: "child",
              },
              readRaceResult,
            );
            worker.go();
            const [mine, theirs] = await Promise.all([
              raceStore(store, { ...job, side: "parent" }),
              worker.result,
            ]);
            const revisions = [...mine.revisions, ...theirs.revisions].sort(
              (a, b) => a - b,
            );
            expect(revisions).toEqual(
              Array.from({ length: 2 * raceSize }, (_, at) => at + 1),
            );
            const versions = await store.listVersions("xp", { limit: 1_000 });
            expect(versions.items.map((v) => v.number)).toEqual(
              Array.from({ length: 2 * raceSize }, (_, at) => at + 1),
            );
            expect(versions.items.map((v) => v.id).sort()).toEqual(
              [...mine.versions, ...theirs.versions].sort(),
            );
            const { changes } = await store.changesSince(0n, 1_000);
            expect(
              changes.filter((c) => c.kind === "service" && c.id === "xp"),
            ).toHaveLength(2 * raceSize);
            // The audit chain stays one line across processes: no fork.
            expect(
              [...mine.audit, ...theirs.audit].sort((a, b) => a - b),
            ).toEqual(Array.from({ length: 2 * raceSize }, (_, at) => at + 1));
            const chain = await store.listAudit({ limit: 1_000 });
            let previous = AUDIT_GENESIS_HASH;
            for (const entry of chain.items) {
              expect(entry.prevHash).toBe(previous);
              previous = entry.hash;
            }
            expect((await store.getAuditHead())?.hash).toBe(previous);
          });
        },
        CROSS_PROCESS_TIMEOUT_MS,
      );

      test(
        "two processes writing CAPTCHA bans of the same subjects: each keeps both processes' profiles",
        async () => {
          const harness = options.crossProcess;
          if (harness === undefined) {
            throw new Error(
              `${name} advertises multiProcess but the kit was given no crossProcess harness, so the claim is untested`,
            );
          }
          await withStore(factory, async (store) => {
            const subjects = ["192.0.2.100", "192.0.2.101", "192.0.2.102"];
            const rounds = Math.max(1, Math.ceil(raceSize / 4));
            const worker = await startWorker(
              {
                module: harness.module,
                ...(harness.export === undefined
                  ? {}
                  : { export: harness.export }),
                options: childOptions(harness.options(store)),
                docId: "xp-bans",
                policyId: "xp-bans",
                count: 0,
                side: "child",
                bans: { subjects, profile: "otp", rounds },
              },
              readBanResult,
            );
            worker.go();
            const [mine, theirs] = await Promise.all([
              raceBans(store, { subjects, profile: "login", rounds }),
              worker.result,
            ]);
            expect(mine + theirs.written).toBe(2 * subjects.length * rounds);
            for (const ip of subjects) {
              const ban = await store.getBan(
                banId("global", { type: "ip", value: ip }),
              );
              expect(ban?.profiles, ip).toEqual(["login", "otp"]);
              expect(ban?.count, ip).toBe(2 * rounds);
            }
          });
        },
        CROSS_PROCESS_TIMEOUT_MS,
      );
    }
  });
}

/** An audit entry on `prevHash`, its hash derived from it and `k`, by `actor`, at `k` seconds. */
/** A ban to write on `ip`, `global` and automatic unless `over` says otherwise. */
function banInput(
  ip: string,
  over: Partial<BanInputRecord> = {},
): BanInputRecord {
  return {
    scope: "global",
    subject: { type: "ip", value: ip },
    action: "ban",
    reason: "too many sign-in failures",
    source: "auto",
    expiresAt: Date.now() + 600_000,
    rule: "counted:login",
    ...over,
  };
}

function auditInput(
  prevHash: string,
  k: number,
  actor = `op_${k}`,
): AuditInput {
  const hash = new Bun.CryptoHasher("sha256")
    .update(`${prevHash}|${k}|${actor}`)
    .digest("hex");
  return {
    hash,
    prevHash,
    at: k * 1_000,
    actor,
    action: "service.put",
    scope: `service:s${k}`,
    entry: { k },
  };
}
