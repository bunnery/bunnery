import { Database } from "bun:sqlite";
import { storeTables } from "@bunnery/security/store";

// What a copy of the database file holds.
const db = new Database("security.sqlite", { readonly: true });
const { docs } = storeTables("bun_security_");
const rows = db
  .query(`SELECT doc FROM ${docs} WHERE kind = 'partnerClient'`)
  .values();
const file = JSON.stringify(rows);
db.close();
const secret = await Bun.file("partner-secret.txt").text();
console.log("Client secret in the file:", file.includes(secret));
console.log("Signing secret sealed:", file.includes("$sealed"));
