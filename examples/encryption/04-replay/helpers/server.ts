/**
 * One of the server processes of `several-processes.ts`. It answers how many
 * payments this process handled, and writes its port to standard output.
 * A helper, not an example.
 */
import { createCache, sqliteDriver } from "@bunnery/cache";
import type { ReplayStore } from "@bunnery/encryption/http";
import {
  encryptedRoute,
  memoryReplayStore,
  replayStore,
} from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";
import { createApp } from "../../shared/app";

const { ENCRYPTION_PRIVATE_KEYS, REPLAY_FILE } = Bun.env;

/** The ids are in a file that the processes share, or in this one's memory. */
const store: ReplayStore = REPLAY_FILE
  ? replayStore(createCache({ driver: sqliteDriver({ path: REPLAY_FILE }) }))
  : memoryReplayStore();

let payments = 0;
const app = createApp();
app.post(
  "/payments",
  encryptedRoute(createDecryptor({ keys: ENCRYPTION_PRIVATE_KEYS! }), {
    replay: { store },
  }),
  (_req, res) => void res.json({ payments: ++payments }),
);
const { port } = await app.listen(0);
console.log(port);
