/**
 * The lock that keeps a SQLite transaction to itself.
 *
 * Bun's SQLite client is one connection, so a transaction opened on it with
 * `BEGIN IMMEDIATE` is open for every statement on that client, not only for
 * the ones its own callback issues. Without this lock, a statement from
 * another caller that runs while the transaction waits on something reads the
 * transaction's uncommitted rows, and its own write is committed or rolled
 * back with the transaction, whose callback never asked for it.
 *
 * So a guarded client's `unsafe` waits while a transaction is open on it, and
 * runs at once from inside that transaction (its async context, kept with an
 * `AsyncLocalStorage`) so the transaction never waits for itself. With no
 * transaction open it is Bun's own `unsafe` behind one boolean read.
 *
 * Statements Bun runs another way, a tagged template (`` sql`…` ``),
 * `sql.file` or Bun's own `sql.begin`, are not guarded: everything here and in
 * the packages built on it issues its statements through `unsafe`. A statement
 * is judged when `unsafe` is called, which is when every caller here awaits it.
 *
 * Bun's own `sql.begin()` on SQLite shares its transaction the same way, by
 * design: Bun documents that a plain query joins the open transaction
 * (oven-sh/bun#51452).
 *
 * Bun only: it guards `bun`'s `SQL` client.
 */
import type { SQL } from "bun";
import { AsyncLocalStorage } from "node:async_hooks";
import { Mutex } from "@bunnery/common/lib/utils/native";

/** Bun's `unsafe`, as a guarded client kept it. */
type Unsafe = SQL["unsafe"];

/** What `unsafe` binds: the values of its placeholders, as Bun takes them. */
type Values = Parameters<Unsafe>[1];

/**
 * Marks a transaction open (`true`) or settled (`false`) on one client. The
 * function itself names that client's transaction in the async context.
 */
type MarkOpen = (open: boolean) => void;

/** The async context's open transaction, by its client's {@link MarkOpen}. */
const TRANSACTION = new AsyncLocalStorage<MarkOpen>();

/** One guarded SQLite client: what marks its transaction open, and the lock that orders it. */
export class SqliteTransactionLock {
  /** Sets the open flag every statement on the client reads. */
  readonly mark: MarkOpen;
  /** Held by the open transaction, and by each statement that waited for one. */
  readonly mutex = new Mutex();

  /**
   * @param mark Sets the flag the client's replacement `unsafe` reads.
   */
  constructor(mark: MarkOpen) {
    this.mark = mark;
  }

  /**
   * Runs `work` as the client's open transaction: other callers' statements
   * wait until it settles, and every statement issued from inside its async
   * context runs at once.
   */
  async run<T>(work: () => Promise<T>): Promise<T> {
    const mark = this.mark;
    return await this.mutex.runExclusive(async () => {
      mark(true);
      try {
        return await TRANSACTION.run(mark, work);
      } finally {
        mark(false);
      }
    });
  }
}

/** The lock of each guarded client. */
const LOCKS = new WeakMap<SQL, SqliteTransactionLock>();

/**
 * `query`, executed only once the open transaction on `client` has settled.
 * Bun's `Query` runs when it is first awaited (`then`, `catch` or
 * `finally`), so those three wait for the lock first; its other members
 * (`values()`, `raw()`, its use as a fragment) are left as they are.
 */
function waitForTransaction<TRow>(
  client: SQL,
  query: SQL.Query<TRow>,
): SQL.Query<TRow> {
  const lock = LOCKS.get(client);
  if (lock === undefined) {
    return query;
  }
  const run = query.then.bind(query);
  let settled: Promise<TRow> | undefined;
  const execute = (): Promise<TRow> =>
    (settled ??= lock.mutex.runExclusive(async () => await run()));
  const waiting: Pick<Promise<TRow>, "then" | "catch" | "finally"> = {
    then: (onFulfilled, onRejected) => execute().then(onFulfilled, onRejected),
    catch: (onRejected) => execute().catch(onRejected),
    finally: (onFinally) => execute().finally(onFinally),
  };
  return Object.assign(query, waiting);
}

/**
 * The lock of a SQLite `client`, guarding it on first use: its `unsafe` is
 * replaced, and from then on its statements wait for a transaction opened
 * through the lock. Idempotent.
 */
export function sqliteTransactionLock(client: SQL): SqliteTransactionLock {
  let lock = LOCKS.get(client);
  if (lock !== undefined) {
    return lock;
  }
  // A variable of this closure rather than a field: the replacement `unsafe`
  // is called by code the compiler cannot see, and a field it read would be
  // one that code could change, checked on every statement.
  let open = false;
  const mark: MarkOpen = (value) => {
    open = value;
  };
  const statement = client.unsafe.bind(client);
  client.unsafe = function unsafe<TRow>(
    text: string,
    values?: Values,
  ): SQL.Query<TRow> {
    if (!open || TRANSACTION.getStore() === mark) {
      return statement<TRow>(text, values);
    }
    return waitForTransaction(client, statement<TRow>(text, values));
  };
  lock = new SqliteTransactionLock(mark);
  LOCKS.set(client, lock);
  return lock;
}
