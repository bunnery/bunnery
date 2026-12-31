/**
 * The MongoDB driver's `client` option against the real `mongodb` types: a
 * real `MongoClient` is what `MongoDriverOptions.client` accepts. Checked by
 * `bun run check`. Each `@ts-expect-error` is a negative control: if the
 * error ever goes away, the stand-in stopped checking what it names.
 *
 * Only the client is held to the real type. The database and collection
 * stand-ins (`DbLike`, `CollectionLike`) are the shapes the driver calls
 * through, reached from the client's `db()` by a shape check; `mongodb`'s own
 * `Db` and `Collection` are generic and overloaded in ways no structural
 * stand-in matches, and are not assignable to them.
 */
import type { MongoClient } from "mongodb";
import type { MongoClientLike } from "../lib/drivers/mongo/mongo-driver";

declare const client: MongoClient;

export const asClient: MongoClientLike = client;

export const minimal: MongoClientLike = {
  connect: async () => {},
  db: () => ({}),
  close: async () => {},
};

// @ts-expect-error a client without `db` is not a client
export const noDb: MongoClientLike = {
  connect: async () => {},
  close: async () => {},
};

export const stringDb: MongoClientLike = {
  connect: async () => {},
  // @ts-expect-error a `db` that answers a string is not a database
  db: () => "jobs",
  close: async () => {},
};
