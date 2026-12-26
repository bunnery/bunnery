/**
 * An encrypted jobs socket whose server cannot load its private keys: the
 * secret manager they come from is down. The server closes `1011`, and the
 * client says so with the reason `encryption-unavailable`.
 *
 * ```bash
 * bun 08-jobs-live/unavailable.ts
 * ```
 *
 * - `createDecryptor({ keys: () => load() })` loads the keys on first use.
 *   While that fails, every encrypted connection is closed `1011`, with the
 *   reason `ENCRYPTION_UNAVAILABLE`. Nothing is sent in plain text instead.
 * - The client tries again, `maxRefusedRetries` times, then stops as
 *   `refused`: it never got a connection to be live on.
 * - A first load that failed is tried again a second later, at the next
 *   connection: a client that keeps trying (a higher `maxRefusedRetries`)
 *   connects soon after the secret manager comes back.
 */
import { createEncryptor } from "@bunnery/encryption";
import { createDecryptor } from "@bunnery/encryption/server";
import { JOBS_API_WS_CLOSE } from "@bunnery/jobs/api/contract";
import { keys } from "../shared/app";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { serveJobs, until } from "./helpers/jobs";

title("The jobs API's encrypted socket: no keys on the server");

/** Whether the secret manager answers. */
let up = false;
/** How many times the server asked it for the keys. */
let asked = 0;

const served = await serveJobs({
  websocket: {
    encryption: {
      decryptor: createDecryptor({
        keys: async () => {
          asked++;
          if (!up) throw new Error("the secret manager is down");
          return keys.privateKey;
        },
      }),
    },
  },
});

try {
  step("The keys do not load");
  const live = served.connect({
    url: served.url,
    encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    maxRefusedRetries: 1,
  });
  const refused = await until(live, "refused", (s) => s.state === "refused");
  show("snapshot", refused);
  checkEqual("the reason", refused.reason, "encryption-unavailable");
  checkEqual("the close", refused.lastClose, {
    code: JOBS_API_WS_CLOSE.ENCRYPTION_UNAVAILABLE,
    reason: "ENCRYPTION_UNAVAILABLE",
  });
  show("the server asked for its keys", `${asked} times`);

  step("They load again; a client that keeps trying connects");
  up = true;
  const patient = served.connect({
    url: served.url,
    encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    maxRefusedRetries: 100,
    reconnect: { initialMs: 250, maxMs: 500 },
  });
  const back = await until(patient, "live", (s) => s.state === "live");
  checkEqual("live", back.state, "live");
  show("the server asked for its keys", `${asked} times`);
} finally {
  await served.close();
}

summary();
