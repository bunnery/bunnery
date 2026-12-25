/** The partner's public keys and the replay store the guard claims nonces in. */
import type { KeyObject } from "node:crypto";
import type { ReplayStore } from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { Injectable } from "@nestjs/common";

@Injectable()
export class WebhookKeys {
  /** The registered keys by id; an id deleted here is refused at once. */
  readonly keys = new Map<string, KeyObject>();

  /** One process here; `replayStore(cache)` when the API runs on several. */
  readonly replay: ReplayStore = memoryReplayStore();

  /** The key registered as `keyId`, or `undefined` for one unknown or revoked. */
  lookup(keyId: string): KeyObject | undefined {
    return this.keys.get(keyId);
  }
}
