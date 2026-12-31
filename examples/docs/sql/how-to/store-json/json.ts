import process from "node:process";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";

const url = process.env.DATABASE_URL ?? "./prefs.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The app database");

// jsonType: a document stored and read back whole.
await sql.unsafe(`CREATE TABLE IF NOT EXISTS users (
  id ${dialect.idType} NOT NULL PRIMARY KEY,
  prefs ${dialect.jsonType}
)`);

interface Prefs {
  theme: "light" | "dark";
  tags: string[];
  note: string;
}
const prefs: Prefs = {
  theme: "dark",
  tags: ["beta", "admin"],
  note: '{"looks": "like JSON"}', // a string, kept as a string
};

// Postgres needs the JSON text cast; elsewhere it is a plain "?".
const p = (n: number) => dialect.placeholder(n);
const save = `INSERT INTO users (id, prefs)
  VALUES (${p(1)}, ${dialect.jsonParameter(p(2))})
  ${dialect.upsertOnConflict(["id"])}
  prefs = ${dialect.upsertIncoming("prefs")}`;
await sql.unsafe(save, ["ada", dialect.jsonIn(prefs)]);

// JSON text, or already parsed on Postgres.
const rows: { prefs: string | Prefs | null }[] = await sql.unsafe(
  `SELECT prefs FROM users WHERE id = ${p(1)}`,
  ["ada"],
);
const back = dialect.jsonOut<Prefs | null>(rows[0]?.prefs, null);
console.log(`theme ${back?.theme}, tags ${back?.tags.join(" and ")}`);
console.log(`note is a ${typeof back?.note}: ${back?.note}`);
await sql.close();
