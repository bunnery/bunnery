import { auth, database } from "./auth";

const dryRun = Bun.argv.includes("--dry-run");
const changes = await database.syncSchema(auth.options, { dryRun });

for (const { kind, table, target } of changes) {
  const name = kind === "add-column" ? `${table}.${target}` : target;
  console.log(`${kind} ${name}`);
}
if (changes.length === 0) console.log("Nothing to change");
else if (dryRun) console.log("Nothing changed: this was a dry run");

await database.close();
