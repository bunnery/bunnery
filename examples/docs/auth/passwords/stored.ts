import { Database } from "bun:sqlite";

const db = new Database("auth.sqlite", { readonly: true });
const row = db.query("SELECT password FROM account").get();
const { password } = row as { password: string };

const kind = password.startsWith("$argon2id$")
  ? "argon2id, by Bun.password"
  : "scrypt, by better-auth";
console.log(`Stored with ${kind}`);
