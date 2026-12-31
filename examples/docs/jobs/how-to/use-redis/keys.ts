import { RedisClient } from "bun";
import process from "node:process";

const url = process.env.REDIS_URL ?? "redis://127.0.0.1:6379/0";
const redis = new RedisClient(url);

// Every key starts with the prefix, then the namespace.
const keys = await redis.keys("jobs:my-app:q:emails:job:*");
console.log(keys.sort().join("\n"));
redis.close();
