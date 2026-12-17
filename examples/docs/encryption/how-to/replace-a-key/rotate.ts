import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";

const oldKeys = generateEncryptionKeys({ id: "2026" });
const newKeys = generateEncryptionKeys({ id: "2027" });

// A page someone opened before you changed the key.
const oldPage = createEncryptor({
  publicKeys: oldKeys.publicKey,
});
const newPage = createEncryptor({
  publicKeys: newKeys.publicKey,
});

// The server has both. The first is the current one.
const decryptor = createDecryptor({
  keys: [newKeys.privateKey, oldKeys.privateKey],
});

const purpose = "note";
for (const page of [oldPage, newPage, newPage]) {
  const message = await page.encrypt("hello", { purpose });
  console.log(await decryptor.decrypt(message, { purpose }));
}

// How much each key is still used.
for (const key of decryptor.stats()) {
  const name = key.current ? "current" : "old";
  console.log(key.id, name, "opened", key.opened);
}

// Once the old key is gone, its messages are refused.
const after = createDecryptor({ keys: newKeys.privateKey });
const late = await oldPage.encrypt("hello", { purpose });
try {
  await after.decrypt(late, { purpose });
} catch (error) {
  console.log(String(error));
}
