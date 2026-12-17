/**
 * Both kinds of message. Each is encrypted with X25519, and where the browser
 * has it with ML-KEM-768 as well, which a quantum computer is not expected to
 * break. The page picks by itself; `requirePostQuantum` refuses to do without.
 *
 * ```bash
 * bun 02-keys/post-quantum.ts
 * ```
 *
 * - In December 2026 Chrome 155 and later and Bun have ML-KEM; Safari has
 *   not. `shared/platform.ts` takes it away for a moment, to be a Safari.
 * - On the **encryptor**, `requirePostQuantum` keeps the value in the page:
 *   nothing is sent. On the **decryptor** it refuses the message on arrival,
 *   when it has already travelled. So set it on both sides.
 * - `stats()` counts both kinds, to see how many visitors have it before you
 *   require it.
 */
import {
  createEncryptor,
  EncryptionUnsupportedError,
} from "@bunnery/encryption";
import { createDecryptor } from "@bunnery/encryption/server";
import { decryptor, keys } from "../shared/app";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { withoutMlKem } from "../shared/platform";

title("Post-quantum protection");

const purpose = "note";
const encryptor = createEncryptor({ publicKeys: keys.publicKey });

/* ------------------------------------------------------------------ */
step("The page uses what the browser has");

const both = await encryptor.encrypt("hi", { purpose });
const x25519 = await withoutMlKem(() => encryptor.encrypt("hi", { purpose }));
show("with ML-KEM and X25519", `${both.length} characters`);
show("with X25519 alone", `${x25519.length} characters`);
check("ML-KEM's share is most of a short message", both.length > 1_500);
check("without it, the message is small", x25519.length < 200);

checkEqual(
  "the server opens one",
  await decryptor.decrypt(both, { purpose }),
  "hi",
);
checkEqual(
  "and the other, with the same key",
  await decryptor.decrypt(x25519, { purpose }),
  "hi",
);
const [usage] = decryptor.stats();
checkEqual(
  "stats() counts them apart",
  [usage?.opened, usage?.postQuantum],
  [2, 1],
);

/* ------------------------------------------------------------------ */
step("requirePostQuantum");

const strictPage = createEncryptor({
  publicKeys: keys.publicKey,
  requirePostQuantum: true,
});
const unsupported = await withoutMlKem(() =>
  checkRejects(
    "the page does not encrypt without it",
    () => strictPage.encrypt("hi", { purpose }),
    { name: "EncryptionUnsupportedError" },
  ),
);
checkEqual(
  "the reason, to tell the visitor about",
  unsupported instanceof EncryptionUnsupportedError && unsupported.reason,
  "post-quantum",
);

const strictServer = createDecryptor({
  keys: keys.privateKey,
  requirePostQuantum: true,
});
await checkRejects(
  "the server refuses a message without it",
  () => strictServer.decrypt(x25519, { purpose }),
  { name: "DecryptionError", code: "POST_QUANTUM_REQUIRED" },
);
checkEqual(
  "and opens one that has it",
  await strictServer.decrypt(both, { purpose }),
  "hi",
);

summary();
