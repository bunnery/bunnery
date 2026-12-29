import { Database } from "bun:sqlite";
import { SqlDriver } from "@bunnery/jobs";

// Makes the tables, as any version does on its first connect.
const driver = new SqlDriver({ url: "sqlite://jobs.db" });
await driver.connect();
await driver.close();

// Then makes them look older: an index this version adds is gone.
const db = new Database("jobs.db");
db.run("DROP INDEX ix_bun_jobs_jobs_fin");
db.close();
console.log("jobs.db now looks like an older version's");
