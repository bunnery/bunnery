/**
 * The SQLite store's reads wait for a transaction open on its client. The
 * store runs on one SQLite connection, so while a rollup's transaction is
 * open a read issued beside it would otherwise run inside it: it would see
 * the rollup's rows before they commit, and keep them after a rollback. A
 * rollup is paused after its rows are written and then fails; a series read
 * issued during the pause waits for it, and reads nothing.
 */
import type { SQL } from "bun";
import type {
  SecurityStoreCapabilities,
  SecurityStoreDriver,
} from "../../lib/store/index";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { dialectFor, openSqlClient } from "@bunnery/sql";
import { DEFAULT_STORE_PREFIX } from "../../lib/store/index";
import { sqlSecurityStore } from "../../lib/store/sql";

const dir = mkdtempSync(join(tmpdir(), "bun-security-sqlite-transaction-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 10, 17);

/** What `sqliteStore` declares; the store is built here to reach its test seam. */
const CAPABILITIES: SecurityStoreCapabilities = {
  durable: true,
  multiProcess: true,
  multiHost: false,
  transactions: true,
  changeFeed: "poll",
  analytics: true,
  cidrQuery: false,
  readOnly: false,
};

/** Whether `promise` settles within `ms`. */
async function settlesWithin(
  promise: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  const pending = Symbol("pending");
  const result = await Promise.race([
    promise.then(
      () => undefined,
      () => undefined,
    ),
    Bun.sleep(ms).then(() => pending),
  ]);
  return result !== pending;
}

describe("sqlite store: a read beside an open transaction", () => {
  const opened: SecurityStoreDriver[] = [];
  const releases: (() => void)[] = [];
  afterEach(async () => {
    for (const release of releases.splice(0)) release();
    for (const store of opened.splice(0)) await store.close();
  });

  it("waits for a rollup that rolls back, and never sees its rows", async () => {
    let reach!: () => void;
    const reached = new Promise<void>((resolve) => {
      reach = resolve;
    });
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    releases.push(release);
    const file = join(dir, `store-${(files += 1)}.sqlite`);
    const store = sqlSecurityStore({
      name: "sqlite",
      dialect: dialectFor("sqlite"),
      open: () =>
        openSqlClient("sqlite", { url: `sqlite://${file}` }, "test", {
          max: 1,
        }),
      prefix: DEFAULT_STORE_PREFIX,
      capabilities: CAPABILITIES,
      now: Date.now,
      rollupWritten: async (_tx: SQL) => {
        reach();
        await released;
        throw new Error("the rollup fails");
      },
    });
    opened.push(store);
    await store.addCounters!([
      { service: "api", metric: "m", at: T0, value: 1 },
    ]);
    const rolling = store.rollup!("minute", "hour", T0 + HOUR);
    rolling.catch(() => {});
    await reached;

    const reading = store.series!({
      tier: "hour",
      metric: "m",
      from: T0,
      to: T0 + 2 * HOUR,
    });
    expect(await settlesWithin(reading, 100)).toBe(false);
    release();
    await expect(rolling).rejects.toThrow("the rollup fails");
    expect(await reading).toEqual([]);
    // The minute row the rollup read is still there, and nothing was carried up.
    const minutes = await store.series!({
      tier: "minute",
      metric: "m",
      from: T0,
      to: T0 + HOUR,
    });
    expect(minutes.map((point) => point.value)).toEqual([1]);
  });
});
