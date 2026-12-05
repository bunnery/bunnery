import type { OnApplicationShutdown } from "@nestjs/common";
import { Injectable } from "@nestjs/common";
import { SQL } from "bun";

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  /** The connection every part of the app shares. */
  readonly sql = new SQL("sqlite://app.sqlite");

  async onApplicationShutdown() {
    await this.sql.close();
  }
}
