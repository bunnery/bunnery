import type { KeyObject } from "node:crypto";
import type { ReplayStore } from "@bunnery/signatures";
import { createPublicKey } from "node:crypto";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { Injectable } from "@nestjs/common";
import { StoredKey } from "./webhooks.interface";

const stored = StoredKey.parse(await Bun.file("sender-public.json").json());

/** The senders' public keys, and the store each signature is claimed in. */
@Injectable()
export class KeysService {
  readonly #keys = new Map<string, KeyObject>([
    [
      stored.keyId,
      createPublicKey({
        key: { kty: "OKP", crv: "Ed25519", x: stored.x },
        format: "jwk",
      }),
    ],
  ]);

  /** One process here; replayStore(cache) over @bunnery/cache for several. */
  readonly replay: ReplayStore = memoryReplayStore();

  /** The key registered as keyId, or undefined: unknown or revoked. */
  lookup(keyId: string): KeyObject | undefined {
    return this.#keys.get(keyId);
  }
}
