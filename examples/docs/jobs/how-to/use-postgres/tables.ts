import { SQL } from "bun";
import process from "node:process";

const url =
  process.env.DATABASE_URL ?? "postgres://user:password@127.0.0.1:5432/app";
const sql = new SQL(url);

const rows: { table_name: string }[] = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'jobs' AND table_name = 'app_jobs'`;
console.log(rows.length === 1 ? "Found jobs.app_jobs" : "Not found");
await sql.close();
