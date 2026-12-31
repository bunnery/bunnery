import type { BunHttpAdapter } from "@bunnery/common";

/** What runs when an app is closed: a queue's workers, a cache's or a database's connection. */
type Closer = () => Promise<void> | void;

/** Each app's closers, in the order they were registered. */
const closers = new WeakMap<BunHttpAdapter, Closer[]>();

/**
 * Registers `close` to run when `app` is closed with {@link closeApp}, after
 * its server has stopped taking requests. Closers run last registered
 * first, so what was set up last (and may use what came before) closes first.
 */
export function onClose(app: BunHttpAdapter, close: Closer): void {
  const list = closers.get(app) ?? [];
  list.push(close);
  closers.set(app, list);
}

/**
 * Closes `app`: stops its server, letting the requests in flight finish,
 * then runs every closer {@link onClose} registered. A closer that fails
 * does not stop the others; the first failure is thrown once all have run.
 */
export async function closeApp(app: BunHttpAdapter): Promise<void> {
  await app.close();
  const list = closers.get(app) ?? [];
  closers.delete(app);
  const failures: Error[] = [];
  for (const close of list.reverse()) {
    try {
      await close();
    } catch (error) {
      failures.push(error instanceof Error ? error : new Error(String(error)));
    }
  }
  const [first] = failures;
  if (first !== undefined) throw first;
}
