import { Database } from "bun:sqlite";
import {
  CacheDecryptError,
  fieldKeyId,
  fieldKeyRing,
  openField,
  sealField,
} from "@bunnery/cache/encryption";

// Keys are 32 bytes. In production, read them from your
// secret store; here each run makes its own.
const newKey = () => crypto.getRandomValues(new Uint8Array(32));
const november = { id: "2026-11", key: newKey() };
let ring = fieldKeyRing([november]);

// Each value is bound to its table, row and column.
const where = (id: number) => ({
  purpose: "app/accounts",
  bind: ["accounts", String(id), "api_token"],
});
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const db = new Database(":memory:");
const columns = "id INTEGER, name TEXT, api_token BLOB";
db.run(`CREATE TABLE accounts (${columns})`);
const insert = db.query("INSERT INTO accounts VALUES (?, ?, ?)");
const tokenQuery = db.query<{ api_token: Uint8Array }, [number]>(
  "SELECT api_token FROM accounts WHERE id = ?",
);
function tokenOf(id: number): Uint8Array {
  const row = tokenQuery.get(id);
  if (row === null) throw new Error(`no account ${id}`);
  return row.api_token;
}

// 1. Seal each token before it is written.
insert.run(1, "Ada", sealField("ada-token", ring, where(1)));
insert.run(2, "Grace", sealField("grace-token", ring, where(2)));

const stored = tokenOf(1);
const visible = text(stored).includes("ada-token");
console.log(`The row shows the token: ${visible}`);
const opened = text(openField(stored, ring, where(1)));
console.log(`Ada's token: ${opened}`);

// 2. Copied to Grace's row, it does not open.
db.run("UPDATE accounts SET api_token = ? WHERE id = 2", [stored]);
try {
  openField(tokenOf(2), ring, where(2));
} catch (error) {
  if (error instanceof CacheDecryptError) {
    console.log(`Copied to row 2: refused (${error.reason})`);
  }
}

// 3. Rotate: the new key seals, the old one still opens.
ring = fieldKeyRing([{ id: "2026-12", key: newKey() }, november]);
insert.run(3, "Alan", sealField("alan-token", ring, where(3)));
const after = text(openField(stored, ring, where(1)));
console.log(`Ada's token, after: ${after}`);

// fieldKeyId names each row's key, to find what to re-seal.
const rows = db
  .query<{ id: number; api_token: Uint8Array }, []>(
    "SELECT id, api_token FROM accounts",
  )
  .all();
for (const row of rows) {
  console.log(`Row ${row.id}: key ${fieldKeyId(row.api_token)}`);
}

db.close();
