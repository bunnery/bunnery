/**
 * Each way an encrypted jobs socket refuses a client, and what the client's
 * `snapshot()` says of it.
 *
 * ```bash
 * bun 08-jobs-live/refusals.ts
 * ```
 *
 * | The client | The server | `state`, `reason` | The close |
 * |---|---|---|---|
 * | plain, no `encryptor` | encrypted only | `refused`, `refused` | none: the upgrade is refused |
 * | plain | `allowPlain: true` | `live` | |
 * | encrypted for another key | | `refused`, `encryption-refused` | `1008`, `UNKNOWN_KEY` |
 * | encrypted for another `audience` | | `refused`, `encryption-refused` | `1008`, `DECRYPTION_FAILED` |
 * | without ML-KEM (an older browser) | `requirePostQuantum: true` | `refused`, `encryption-refused` | `1008`, `POST_QUANTUM_REQUIRED` |
 *
 * A refused client does not try again by itself: the same keys would be
 * refused the same way. `open()` tries once more, after you fixed the cause.
 *
 * `allowPlain` lets plain clients in beside encrypted ones, for a move to
 * encryption. Anybody on the way can then make an encrypted client look
 * like a plain one by changing what it offers, so the encrypted client's
 * `bun-jobs.v1.encrypted` is checked, sealed, by the server: turn
 * `allowPlain` off once every client encrypts.
 */
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { JOBS_API_WS_CLOSE } from "@bunnery/jobs/api/contract";
import { decryptor, keys } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { withoutMlKem } from "../shared/platform";
import { serveJobs, until } from "./helpers/jobs";

title("The jobs API's encrypted socket: its refusals");

const served = await serveJobs({ websocket: { encryption: { decryptor } } });
const open = await serveJobs({
  websocket: { encryption: { decryptor, allowPlain: true } },
});
const strict = await serveJobs({
  websocket: {
    encryption: {
      decryptor: createDecryptor({
        keys: keys.privateKey,
        requirePostQuantum: true,
      }),
    },
  },
});

try {
  step("A plain client, against an encrypted-only socket");
  {
    const live = served.connect({ url: served.url, maxRefusedRetries: 0 });
    const refused = await until(live, "refused", (s) => s.state === "refused");
    show("snapshot", refused);
    checkEqual("refused", refused.reason, "refused");
    // Refused at the upgrade, it never had a session. (The close code is
    // the WebSocket's own: 1006, or 1002 on an older Bun.)
    checkEqual("at the upgrade: no session", live.sessionId, undefined);
  }

  step("The same client, let in by allowPlain");
  {
    const live = open.connect({ url: open.url });
    checkEqual(
      "live",
      (await until(live, "live", (s) => s.state === "live")).state,
      "live",
    );
    check(
      "and the proxy reads it, as it would any plain socket",
      open.proxy.saw('"type":"hello"'),
    );
  }

  step("Encrypted for another key, and for another audience");
  for (const [label, encryptor, code] of [
    [
      "another key",
      createEncryptor({
        publicKeys: generateEncryptionKeys({ id: "someone-else" }).publicKey,
      }),
      "UNKNOWN_KEY",
    ],
    [
      "another audience",
      createEncryptor({ publicKeys: keys.publicKey, audience: "another-app" }),
      "DECRYPTION_FAILED",
    ],
  ] as const) {
    const live = served.connect({ url: served.url, encryptor });
    const refused = await until(
      live,
      `${label} refused`,
      (s) => s.state === "refused",
    );
    show(label, refused.detail);
    checkEqual(`${label}: the reason`, refused.reason, "encryption-refused");
    checkEqual(`${label}: the close`, refused.lastClose, {
      code: JOBS_API_WS_CLOSE.POLICY,
      reason: code,
    });
  }

  step("Without ML-KEM, against a server that requires post-quantum keys");
  {
    // An older browser has X25519 alone: `withoutMlKem` runs the client
    // as in one.
    await withoutMlKem(async () => {
      const live = strict.connect({
        url: strict.url,
        encryptor: createEncryptor({ publicKeys: keys.publicKey }),
      });
      const refused = await until(
        live,
        "refused",
        (s) => s.state === "refused",
      );
      show("snapshot", refused.detail);
      checkEqual("the reason", refused.reason, "encryption-refused");
      checkEqual(
        "the close's reason",
        refused.lastClose?.reason,
        "POST_QUANTUM_REQUIRED",
      );
    });
    // Control: the same server lets in a client that has ML-KEM.
    const modern = strict.connect({
      url: strict.url,
      encryptor: createEncryptor({ publicKeys: keys.publicKey }),
    });
    checkEqual(
      "a client with ML-KEM is let in",
      (await until(modern, "live", (s) => s.state === "live")).state,
      "live",
    );
  }
} finally {
  await served.close();
  await open.close();
  await strict.close();
}

summary();
