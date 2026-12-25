/**
 * MongoDB's indexes kept in step with a driver's definition:
 * `syncMongoIndexes()`.
 *
 * ```bash
 * EXAMPLE_MONGODB_URL=mongodb://localhost:27017 bun 05-mongo/indexes.ts
 * ```
 *
 * - MongoDB names an index after its key pattern (`tenant_1_at_-1`), so an
 *   index a driver no longer defines looks exactly like one an operator
 *   added by hand. A sync creates what the definition lists and drops an
 *   index only when the `retired` list names it.
 * - `dryRun: true` reports the changes and applies none; a second sync
 *   finds nothing to do.
 * - `expireAfterSeconds` makes a TTL index.
 * - `loadMongoClient()` loads the optional `mongodb` peer on its first
 *   call, for code that opens its own client; here the example imports
 *   `mongodb` itself, and checks the two are the same class.
 * - It skips visibly without `EXAMPLE_MONGODB_URL`, and fails when the URL
 *   is set but the server does not answer. Its database is named with this
 *   process's id and dropped at the end.
 */
import process from "node:process";
import { loadMongoClient, syncMongoIndexes } from "@bunnery/sql/mongo";
import type { MongoIndexSchema } from "@bunnery/sql/mongo";
import { MongoClient } from "mongodb";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("MongoDB index sync");

const url = process.env.EXAMPLE_MONGODB_URL;
if (url === undefined || url === "") {
  console.log("skipped: EXAMPLE_MONGODB_URL is unset");
  process.exit(0);
}

// loadMongoClient() answers the driver's MongoClient, loaded on first call.
const Loaded = await loadMongoClient("The MongoDB example");
check(
  "loadMongoClient() loads the mongodb peer's MongoClient",
  (Loaded as unknown) === MongoClient,
);
const client = new MongoClient(url, { serverSelectionTimeoutMS: 10_000 });
try {
  await client.connect();
} catch (error) {
  throw new Error(
    `mongodb: its URL is set but it cannot be reached (${(error as Error).message})`,
    { cause: error },
  );
}
const name = `bun_sql_example_${process.pid}`;
const db = client.db(name);

/** The index names a collection has, the default `_id_` aside. */
const namesOf = async (collection: string) =>
  (await db.collection(collection).indexes())
    .map((index) => String(index.name))
    .filter((index) => index !== "_id_")
    .sort();

try {
  step("what an older version left, and an index an operator added");
  await db.collection("audit").insertOne({ tenant: "acme", at: new Date() });
  await db.collection("audit").createIndex({ at: 1 });
  await db.collection("audit").createIndex({ actor: 1 });
  show("the indexes", await namesOf("audit"));

  const schema: MongoIndexSchema = {
    indexes: [
      { collection: "audit", key: { tenant: 1, at: -1 } },
      { collection: "audit", key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    ],
    retired: [{ collection: "audit", name: "at_1" }],
  };

  step("the plan");
  const plan = await syncMongoIndexes(db, schema, {
    dryRun: true,
  });
  show(
    "the plan",
    plan.map((change) => `${change.kind} ${change.target}`),
  );
  checkEqual(
    "two to create, the retired one to drop",
    plan.map((change) => `${change.kind} ${change.target}`),
    [
      "create-index tenant_1_at_-1",
      "create-index expiresAt_1",
      "drop-index at_1",
    ],
  );
  checkEqual(
    "nothing applied",
    plan.filter((change) => change.applied).length,
    0,
  );

  step("the sync");
  const applied = await syncMongoIndexes(db, schema);
  check(
    "every change applied",
    applied.every((change) => change.applied),
    applied,
  );
  const names = await namesOf("audit");
  show("the indexes now", names);
  checkEqual(
    "the defined ones made, the retired one gone, the operator's kept",
    names,
    ["actor_1", "expiresAt_1", "tenant_1_at_-1"],
  );
  const ttl = (await db.collection("audit").indexes()).find(
    (index) => index.name === "expiresAt_1",
  );
  checkEqual("expiresAt_1 is a TTL index", ttl?.expireAfterSeconds, 0);
  checkEqual(
    "a second sync finds nothing to do",
    (await syncMongoIndexes(db, schema)).length,
    0,
  );
} finally {
  await db.dropDatabase();
  await client.close();
}

summary();
