/**
 * Encrypting one value — start here. `createEncryptor()` is the page's half,
 * with the public key; `createDecryptor()` is the server's, with the private
 * key. Each step is asserted.
 *
 * ```bash
 * bun 01-values/basics.ts
 * ```
 *
 * - The **purpose** is sealed inside the message: a value that was encrypted
 *   as a `"pin"` is refused where a `"card"` is expected. The **audience**
 *   does the same for a whole environment, such as production and staging.
 * - Each call gives another string, also for the same value, so encrypted
 *   values cannot be compared or searched.
 * - `decrypt()` answers `unknown`: anyone with the public key can encrypt
 *   anything. `schema.ts` beside this file decrypts and validates in one step.
 * - A `DecryptionError` has a `code`, and never says why in words that quote
 *   the value. `WRONG_PURPOSE` and the others are in the README's table.
 */
import { createEncryptor, DecryptionError } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Encrypting one value");

// A real pair is made once, with `bunx @bunnery/encryption keygen`.
const { publicKey, privateKey } = generateEncryptionKeys();

/* ------------------------------------------------------------------ */
step("The page encrypts, the server decrypts");

const encryptor = createEncryptor({ publicKeys: publicKey });
const decryptor = createDecryptor({ keys: privateKey });

const card = "4242 4242 4242 4242";
const sealed = await encryptor.encrypt(card, { purpose: "card" });
show("what travels", `${sealed.slice(0, 60)}… (${sealed.length} characters)`);
check("the value is not in it", !atob(toBase64(sealed)).includes(card));
checkEqual(
  "the server reads the value",
  await decryptor.decrypt(sealed, { purpose: "card" }),
  card,
);

const again = await encryptor.encrypt(card, { purpose: "card" });
check("the same value gives another string each time", again !== sealed);

/* ------------------------------------------------------------------ */
step("Anything JSON can hold, and bytes");

const profile = { name: "Ada", tags: ["a", "b"], address: { city: "London" } };
checkEqual(
  "an object",
  await decryptor.decrypt(
    await encryptor.encrypt(profile, { purpose: "profile" }),
    { purpose: "profile" },
  ),
  profile,
);
checkEqual(
  "bytes come back as bytes",
  await decryptor.decrypt(
    await encryptor.encrypt(new Uint8Array([1, 2, 255]), { purpose: "scan" }),
    { purpose: "scan" },
  ),
  new Uint8Array([1, 2, 255]),
);
await checkRejects(
  "what JSON would empty without a word is refused",
  () => encryptor.encrypt({ ids: new Set([1]) }, { purpose: "ids" }),
  { name: "TypeError" },
);

/* ------------------------------------------------------------------ */
step("A value is for one purpose, and for one audience");

await checkRejects(
  "a card is not accepted as a pin",
  () => decryptor.decrypt(sealed, { purpose: "pin" }),
  { name: "DecryptionError", code: "WRONG_PURPOSE" },
);
const staging = createDecryptor({ keys: privateKey, audience: "staging" });
await checkRejects(
  "nor in another environment, with the same key",
  () => staging.decrypt(sealed, { purpose: "card" }),
  { name: "DecryptionError", code: "DECRYPTION_FAILED" },
);

/* ------------------------------------------------------------------ */
step("What does not decrypt, and how it is reported");

// One letter in the middle, changed on the way.
const middle = Math.floor(sealed.length / 2);
const changed =
  sealed.slice(0, middle) +
  (sealed[middle] === "A" ? "B" : "A") +
  sealed.slice(middle + 1);
const error = await checkRejects(
  "a message that was changed on the way",
  () => decryptor.decrypt(changed, { purpose: "card" }),
  { name: "DecryptionError", code: "DECRYPTION_FAILED" },
);
check("it is a DecryptionError to test for", error instanceof DecryptionError);
check(
  "its message does not quote the value",
  error !== undefined && !Bun.inspect(error).includes("4242"),
);
await checkRejects(
  "a value that was sent in plain text",
  () => decryptor.decrypt(card, { purpose: "card" }),
  { name: "DecryptionError", code: "MALFORMED" },
);
await checkRejects(
  "a message for a key this server does not have",
  async () =>
    decryptor.decrypt(
      await createEncryptor({
        publicKeys: generateEncryptionKeys({ id: "other" }).publicKey,
      }).encrypt(card, { purpose: "card" }),
      { purpose: "card" },
    ),
  { name: "DecryptionError", code: "UNKNOWN_KEY" },
);

/** An encrypted value is base64url: `atob()` reads plain base64. */
function toBase64(value: string): string {
  return value.replaceAll("-", "+").replaceAll("_", "/");
}

summary();
