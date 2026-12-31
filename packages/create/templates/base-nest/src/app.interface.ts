import type { BunRouter } from "@bunnery/common";
import type { BunHttpAdapter } from "@bunnery/nest";
import type { INestApplication } from "@nestjs/common";

/** The app `createApp()` builds: initialised, its routes registered, not listening yet. */
export interface App {
  /** The Nest application: `listen()` serves it, `close()` stops it and runs every module's shutdown hook. */
  readonly nest: INestApplication;
  /** The router the controllers' routes are registered on, which `bun run gen:client` documents. */
  readonly router: BunRouter;
  /** Runs a request through the whole app in process, with no port bound, as the tests do. */
  readonly fetch: BunHttpAdapter["fetch"];
  /** Closes the app: the server, then what its modules opened (the jobs' workers, the cache, the database). */
  readonly close: () => Promise<void>;
}
