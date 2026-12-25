/** What the gateway saw of its clients. */
import type { PingOutcome } from "./proxied.interface";
import { Injectable } from "@nestjs/common";

@Injectable()
export class ClientsLog {
  /** How many encrypted connections the gateway was told about. */
  connected = 0;
  /** What `client.ping()` did, for each connection. */
  pings: PingOutcome[] = [];

  /** Runs `send`, answering the name of what it threw, or `"none"`. */
  static outcome(send: () => unknown): string {
    try {
      send();
      return "none";
    } catch (error) {
      return error instanceof Error ? error.name : "unknown";
    }
  }
}
