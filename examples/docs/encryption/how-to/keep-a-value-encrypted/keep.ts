import { Database } from "bun:sqlite";
import { createEncryptor } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";

const keys = generateEncryptionKeys({ id: "2026" });
const db = new Database(":memory:");
db.run("CREATE TABLE accounts (name TEXT, iban TEXT)");

// Your web server: it has the public key, and can only encrypt.
const encryptor = createEncryptor({
  publicKeys: keys.publicKey,
});
const purpose = "iban";
const sealed = await encryptor.encrypt("GB00 TEST 1234", {
  purpose,
});
db.run("INSERT INTO accounts VALUES (?, ?)", ["Ada", sealed]);

// What somebody who copies the database sees.
const row = db
  .query<{ name: string; iban: string }, []>("SELECT name, iban FROM accounts")
  .get()!;
console.log(row.name, "can be read");
console.log("the IBAN is there:", row.iban.includes("1234"));

// The program that pays people: it has the private key.
const decryptor = createDecryptor({ keys: keys.privateKey });
console.log(await decryptor.decrypt(row.iban, { purpose }));

// The same text, taken for something else, is refused.
try {
  await decryptor.decrypt(row.iban, { purpose: "phone" });
} catch {
  console.log("not a phone number");
}
