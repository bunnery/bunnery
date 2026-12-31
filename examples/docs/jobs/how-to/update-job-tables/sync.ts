import process from "node:process";
import { SqlDriver } from "@bunnery/jobs";

const driver = new SqlDriver({ url: "sqlite://jobs.db" });
await driver.connect();

// --apply makes the safe changes; without it, nothing changes.
const apply = process.argv.includes("--apply");
const changes = await driver.syncSchema({ dryRun: !apply });
for (const change of changes) {
  const state = change.applied ? "applied" : "planned";
  const blocking = change.blocking ? ", blocking" : "";
  console.log(`${state}: ${change.kind} ${change.target}${blocking}`);
}
if (changes.length === 0) console.log("up to date");
await driver.close();
