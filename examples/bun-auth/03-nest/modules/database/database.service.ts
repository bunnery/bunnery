/**
 * The app's database pool, as a provider: opened with the application and
 * closed by Nest's shutdown. An in-memory SQLite database stands in for the
 * app's own.
 */
import type { OnApplicationShutdown } from "@nestjs/common";
import { Injectable } from "@nestjs/common";
import { SQL } from "bun";

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  /** The pool every provider of this application shares. */
  readonly pool = new SQL(":memory:", { adapter: "sqlite" });
  /** Whether Nest's shutdown has closed the pool. */
  closed = false;

  /** Closes the pool once the application has stopped serving. */
  async onApplicationShutdown(): Promise<void> {
    await this.pool.close();
    this.closed = true;
  }
}
