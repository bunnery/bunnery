/**
 * A SQLite transaction keeps to itself. Bun's SQLite client is one
 * connection, so a transaction `dialect.transaction` opens is open for every
 * statement on that client: statements from other callers wait for it, and
 * neither read its uncommitted rows nor commit or roll back with it, while
 * the transaction's own statements run at once, from anywhere in its async
 * context. Every case runs under a deadline, so a transaction waiting for
 * itself fails rather than hangs.
 */
import type { SQL } from "bun";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL as BunSQL } from "bun";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { dialectFor, openSqlClient } from "../../lib/index";

const DIR = mkdtempSync(join(tmpdir(), "bun-sql-sqlite-transaction-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

const dialect = dialectFor("sqlite");

/** How long a case may take before it counts as a deadlock. */
const DEADLINE_MS = 3000;

/** The clients a case opened, closed when it ends. */
const opened: SQL[] = [];
/** The paused transactions a case started, released when it ends, so a failed case cannot hold the next one up. */
const paused: (() => void)[] = [];
afterEach(async () => {
  for (const release of paused.splice(0)) {
    release();
  }
  await Bun.sleep(5);
  for (const client of opened.splice(0)) {
    await client.close();
  }
});

let files = 0;

/** A file-backed client as an app opens one, with the dialect's pragmas and table `t`. */
async function client(
  open: (file: string) => SQL = (file) =>
    openSqlClient("sqlite", { url: file }, "test"),
): Promise<SQL> {
  const sql = open(join(DIR, `db-${files++}.sqlite`));
  opened.push(sql);
  for (const pragma of dialect.pragmas) {
    await sql.unsafe(pragma);
  }
  await sql.unsafe("CREATE TABLE t (who TEXT NOT NULL)");
  return sql;
}

/** The rows of `t`, in insertion order. */
async function rows(sql: SQL): Promise<string[]> {
  const result = (await sql.unsafe("SELECT who FROM t ORDER BY rowid")) as {
    who: string;
  }[];
  return result.map((row) => row.who);
}

/** `work`, failed when it outlives {@link DEADLINE_MS}. */
async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`deadlocked: not settled in ${DEADLINE_MS}ms`)),
      DEADLINE_MS,
    );
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** A promise and the function that settles it, for pausing a transaction. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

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

/**
 * Starts a transaction that inserts `row`, then pauses until the returned
 * `release` is called, then fails when `fail` is set. `inside` resolves once
 * the row is written.
 */
function pausedTransaction(
  sql: SQL,
  row: string,
  fail: boolean,
): {
  done: Promise<unknown>;
  inside: Promise<void>;
  release: () => void;
} {
  const written = gate();
  const pause = gate();
  const done = dialect.transaction(sql, async (tx) => {
    await tx.unsafe("INSERT INTO t (who) VALUES (?)", [row]);
    written.open();
    await pause.wait;
    if (fail) {
      throw new Error("the transaction fails");
    }
    return "committed";
  });
  // Observed by the case; kept handled meanwhile.
  done.catch(() => {});
  paused.push(pause.open);
  return { done, inside: written.wait, release: pause.open };
}

describe("a SQLite transaction and other callers' statements", () => {
  it("a read from another caller does not see the transaction's uncommitted row", async () => {
    const sql = await client();
    const a = pausedTransaction(sql, "A", true);
    await a.inside;
    const read = rows(sql);
    // It waits for the transaction rather than reading inside it.
    expect(await settlesWithin(read, 100)).toBe(false);
    a.release();
    await expect(inTime(a.done)).rejects.toThrow("the transaction fails");
    expect(await inTime(read)).toEqual([]);
  });

  it("a read from another caller sees the row once the transaction commits", async () => {
    const sql = await client();
    const a = pausedTransaction(sql, "A", false);
    await a.inside;
    const read = rows(sql);
    a.release();
    expect(await inTime(a.done)).toBe("committed");
    expect(await inTime(read)).toEqual(["A"]);
  });

  it("a write from another caller survives the transaction's rollback", async () => {
    const sql = await client();
    const a = pausedTransaction(sql, "A", true);
    await a.inside;
    const write = sql.unsafe("INSERT INTO t (who) VALUES (?)", ["B"]);
    expect(await settlesWithin(write, 100)).toBe(false);
    a.release();
    await expect(inTime(a.done)).rejects.toThrow("the transaction fails");
    await inTime(write);
    expect(await rows(sql)).toEqual(["B"]);
  });

  it("a waiting statement keeps Bun's Query members: values(), catch and finally", async () => {
    const sql = await client();
    const a = pausedTransaction(sql, "A", false);
    await a.inside;
    const values = sql.unsafe("SELECT who FROM t").values();
    const failing = sql.unsafe("SELECT nope FROM t");
    const caught = failing.catch((error: unknown) => String(error));
    let finished = false;
    const finallyDone = sql.unsafe("SELECT 1").finally(() => {
      finished = true;
    });
    a.release();
    expect(await inTime(values)).toEqual([["A"]]);
    expect(await inTime(caught)).toContain("nope");
    await inTime(finallyDone);
    expect(finished).toBe(true);
    // A failed statement leaves the client usable.
    expect(await inTime(rows(sql))).toEqual(["A"]);
  });

  it("guards a client opened without openSqlClient once a transaction runs on it", async () => {
    const sql = await client(
      (file) => new BunSQL({ adapter: "sqlite", filename: file }),
    );
    const a = pausedTransaction(sql, "A", true);
    await a.inside;
    const read = rows(sql);
    const write = sql.unsafe("INSERT INTO t (who) VALUES (?)", ["B"]);
    a.release();
    await expect(inTime(a.done)).rejects.toThrow("the transaction fails");
    expect(await inTime(read)).toEqual([]);
    await inTime(write);
    expect(await rows(sql)).toEqual(["B"]);
  });

  it("an :memory: client is guarded the same way", async () => {
    const sql = openSqlClient("sqlite", { url: ":memory:" }, "test");
    opened.push(sql);
    await sql.unsafe("CREATE TABLE t (who TEXT NOT NULL)");
    const a = pausedTransaction(sql, "A", true);
    await a.inside;
    const read = rows(sql);
    a.release();
    await expect(inTime(a.done)).rejects.toThrow("the transaction fails");
    expect(await inTime(read)).toEqual([]);
  });
});

describe("a SQLite transaction's own statements", () => {
  it("run at once through tx or the client, after awaits, timers and nested calls", async () => {
    const sql = await client();
    const seen = await inTime(
      dialect.transaction(sql, async (tx) => {
        await tx.unsafe("INSERT INTO t (who) VALUES ('tx')");
        await sql.unsafe("INSERT INTO t (who) VALUES ('client')");
        await Bun.sleep(5);
        await new Promise<void>((resolve, reject) => {
          setTimeout(() => {
            sql
              .unsafe("INSERT INTO t (who) VALUES ('timer')")
              .then(() => resolve(), reject);
          }, 1);
        });
        const nested = async () =>
          await sql.unsafe("INSERT INTO t (who) VALUES ('nested')");
        await Promise.all([nested(), Promise.resolve().then(nested)]);
        return await rows(tx);
      }),
    );
    expect(seen).toEqual(["tx", "client", "timer", "nested", "nested"]);
    expect(await rows(sql)).toEqual(seen);
  });

  it("roll back together, the client's included", async () => {
    const sql = await client();
    await expect(
      inTime(
        dialect.transaction(sql, async (tx) => {
          await tx.unsafe("INSERT INTO t (who) VALUES ('tx')");
          await sql.unsafe("INSERT INTO t (who) VALUES ('client')");
          throw new Error("undo");
        }),
      ),
    ).rejects.toThrow("undo");
    expect(await rows(sql)).toEqual([]);
  });
});

describe("SQLite transactions together", () => {
  it("still run one at a time, a read-modify-write each", async () => {
    const sql = await client();
    await sql.unsafe("CREATE TABLE n (v INTEGER NOT NULL)");
    await sql.unsafe("INSERT INTO n (v) VALUES (0)");
    let inside = 0;
    let most = 0;
    const bump = async () =>
      await dialect.transaction(sql, async (tx) => {
        inside++;
        most = Math.max(most, inside);
        const [row] = (await tx.unsafe("SELECT v FROM n")) as { v: number }[];
        await Bun.sleep(2);
        await tx.unsafe("UPDATE n SET v = ?", [(row?.v ?? 0) + 1]);
        inside--;
      });
    await inTime(Promise.all(Array.from({ length: 10 }, bump)));
    expect(most).toBe(1);
    const [row] = (await sql.unsafe("SELECT v FROM n")) as { v: number }[];
    expect(row?.v).toBe(10);
  });

  it("mixed with other callers' statements, finish with every committed write and none rolled back", async () => {
    const sql = await client();
    const work: Promise<unknown>[] = [];
    for (let i = 0; i < 20; i++) {
      const fails = i % 3 === 0;
      work.push(
        dialect
          .transaction(sql, async (tx) => {
            await tx.unsafe("INSERT INTO t (who) VALUES (?)", [`tx-${i}`]);
            await Bun.sleep(1);
            if (fails) {
              throw new Error("rolled back");
            }
          })
          .catch(() => {}),
        sql.unsafe("INSERT INTO t (who) VALUES (?)", [`plain-${i}`]),
      );
    }
    await inTime(Promise.all(work));
    const written = new Set(await rows(sql));
    for (let i = 0; i < 20; i++) {
      expect(written.has(`plain-${i}`)).toBe(true);
      expect(written.has(`tx-${i}`)).toBe(i % 3 !== 0);
    }
    expect(written.size).toBe(20 + 13);
  });
});
