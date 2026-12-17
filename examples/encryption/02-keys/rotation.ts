/**
 * Replacing a key while the app runs. The server holds a ring of private
 * keys, the current one first, so messages for the old key still open until
 * nobody sends them. Each step is asserted.
 *
 * ```bash
 * bun 02-keys/rotation.ts
 * ```
 *
 * 1. Add the new private key **in front**, and deploy the server.
 * 2. Put the new public key in the page, and deploy it.
 * 3. When `decryptor.stats()` says that nothing uses the old key, remove it
 *    and restart.
 *
 * - The key's id is in every message, so the server knows which key to use
 *   and never tries one after the other.
 * - What you **stored** encrypted needs its key for as long as you keep it:
 *   decrypt it and encrypt it again first, as below.
 */
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Keys and rotation");

const purpose = "note";
const old = generateEncryptionKeys({ id: "2026" });
const current = generateEncryptionKeys({ id: "2027" });

/** A page that was loaded before the change, and one after it. */
const oldPage = createEncryptor({ publicKeys: old.publicKey });
const newPage = createEncryptor({ publicKeys: current.publicKey });

/* ------------------------------------------------------------------ */
step("1. The new key in front of the old one");

// In the environment this is one value: ENCRYPTION_PRIVATE_KEYS=<new>,<old>
const decryptor = createDecryptor({
  keys: `${current.privateKey},${old.privateKey}`,
});
const stored = await oldPage.encrypt("from an old page", { purpose });
checkEqual(
  "a page that still has the old key",
  await decryptor.decrypt(stored, { purpose }),
  "from an old page",
);

/* ------------------------------------------------------------------ */
step("2. The new key in the page");

for (const text of ["one", "two"])
  await decryptor.decrypt(await newPage.encrypt(text, { purpose }), {
    purpose,
  });

/* ------------------------------------------------------------------ */
step("3. stats() says who still uses the old one");

const stats = decryptor.stats();
show("stats", stats);
checkEqual(
  "how many messages each key opened, in this process",
  stats.map(({ id, current: first, opened }) => ({ id, first, opened })),
  [
    { id: "2027", first: true, opened: 2 },
    { id: "2026", first: false, opened: 1 },
  ],
);
check(
  "and when the old one was last used",
  Date.now() - (stats[1]?.lastOpenedAt ?? 0) < 60_000,
);

/* ------------------------------------------------------------------ */
step("What was stored moves to the new key before the old one goes");

const moved = await newPage.encrypt(
  await decryptor.decrypt(stored, { purpose }),
  { purpose },
);
const after = createDecryptor({ keys: current.privateKey }); // the restart
checkEqual(
  "the new key alone opens it",
  await after.decrypt(moved, { purpose }),
  "from an old page",
);
await checkRejects(
  "what was left behind does not open any more",
  () => after.decrypt(stored, { purpose }),
  { name: "DecryptionError", code: "UNKNOWN_KEY" },
);

summary();
