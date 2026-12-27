import { Database } from "bun:sqlite";
import { storeTables } from "@bunnery/security/store";
import { october, openStore, ring } from "./store";

// An alert channel, as the control plane saves one.
const url = "https://hooks.example.com/replace-me";
const channel = {
  name: "on-call",
  kind: "webhook",
  url,
  secret: "replace-me-with-a-signing-secret",
};

const store = openStore(ring([october]));
const kind = "alertChannel";
const before = await store.get(kind, "on-call");
await store.put(kind, "on-call", channel, before?.revision ?? null);
await store.close();

// What a copy of the database file holds.
const db = new Database("security.sqlite", { readonly: true });
const { docs } = storeTables("bun_security_");
const rows = db.query(`SELECT doc FROM ${docs}`).values();
const file = JSON.stringify(rows);
db.close();
console.log("URL in the file:", file.includes(url));
console.log("Sealed in the file:", file.includes("$sealed"));

// What the store gives back, with the key.
const reader = openStore(ring([october]));
const read = await reader.get(kind, "on-call");
console.log("Read back:", read?.doc);
await reader.close();
