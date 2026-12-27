import process from "node:process";
import { MongoClient } from "mongodb";

const url = process.env.MONGODB_URL ?? "mongodb://127.0.0.1:27017";
const client = new MongoClient(url);
const orders = client.db("shop").collection("orders");

await orders.insertOne({ customer: "ada", placedAt: new Date() });
// What an older version of the app made:
await orders.createIndex({ placedAt: 1 });
// And one an operator added by hand, for a report:
await orders.createIndex({ status: 1 });

const names = (await orders.indexes()).map((index) => index.name);
console.log(names.join(", "));
await client.close();
