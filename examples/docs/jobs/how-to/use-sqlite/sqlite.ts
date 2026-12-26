import { Database } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { BunJobs } from "@bunnery/jobs";

// On a disk of this server, never a network share.
mkdirSync("data", { recursive: true });

const jobs = new BunJobs({
  namespace: "my-app",
  // The app's own database file can hold the queue too: the
  // prefix keeps the queue's tables apart from the app's.
  driver: {
    type: "sql",
    url: "sqlite://data/app.db",
    tablePrefix: "jobs_",
  },
});
jobs.define<{ to: string }>("welcome", async (job) => {
  console.log(`Welcome sent to ${job.data.to}`);
});
const worker = await jobs.start();
const sent = new Promise<void>((done) => {
  worker.once("completed", () => done());
});
await jobs.now("welcome", { to: "ada@example.com" });
await sent;
await jobs.close();

// A back-up, safe while the app is running: one consistent
// copy of the whole file, queue included.
rmSync("data/backup.db", { force: true });
const db = new Database("data/app.db");
db.run("VACUUM INTO 'data/backup.db'");
db.close();

const copy = new Database("data/backup.db", { readonly: true });
const tables = copy
  .query("SELECT name FROM sqlite_master WHERE name = 'jobs_jobs'")
  .all();
console.log(`The back-up holds the queue: ${tables.length === 1}`);
copy.close();
