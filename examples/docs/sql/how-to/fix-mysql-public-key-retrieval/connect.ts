import process from "node:process";
import {
  isPublicKeyRetrievalRefusal,
  openSqlClient,
} from "@bunnery/sql/connection";

// For a server on your own machine, with no TLS:
// mysql://user:password@127.0.0.1:3306/app?allowPublicKeyRetrieval=true
const url = process.env.DATABASE_URL ?? "";

// openSqlClient moves allowPublicKeyRetrieval out of the URL
// and hands it to Bun's client as the option Bun reads.
const sql = openSqlClient("mysql", { url }, "The app database");
try {
  const rows: { ok: number }[] = await sql.unsafe("SELECT 1 AS ok");
  console.log(`Connected: ${rows[0]?.ok}`);
} catch (error) {
  if (!isPublicKeyRetrievalRefusal(error)) throw error;
  console.log("Refused: add ?allowPublicKeyRetrieval=true, or use TLS");
} finally {
  await sql.close();
}
