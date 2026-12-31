import process from "node:process";
import { syncMongoIndexes } from "@bunnery/sql/mongo";
import type { MongoIndexSchema } from "@bunnery/sql/mongo";
import { MongoClient } from "mongodb";

const url = process.env.MONGODB_URL ?? "mongodb://127.0.0.1:27017";
const client = new MongoClient(url);
const db = client.db("shop");

// The indexes your code needs, and the ones it no longer does.
const schema: MongoIndexSchema = {
  indexes: [
    { collection: "orders", key: { customer: 1, placedAt: -1 } },
    // A TTL index: MongoDB deletes each order at expiresAt.
    {
      collection: "orders",
      key: { expiresAt: 1 },
      expireAfterSeconds: 0,
    },
  ],
  // An index an older version made, dropped by its name.
  retired: [{ collection: "orders", name: "placedAt_1" }],
};

// --dry-run lists the changes and makes none.
const dryRun = process.argv.includes("--dry-run");
const changes = await syncMongoIndexes(db, schema, { dryRun });
if (changes.length === 0) console.log("Nothing to change.");
for (const change of changes) {
  const state = change.applied ? "done" : "planned";
  console.log(`${state}: ${change.kind} ${change.target}`);
}
await client.close();
