import process from "node:process";
import type { DriverConfig } from "@bunnery/jobs";
import { BunQueue } from "@bunnery/jobs";

// One Redis for every program that shares these queues.
const url = process.env.REDIS_URL ?? "redis://127.0.0.1:6379/0";

export const options = {
  namespace: "my-app",
  driver: { type: "redis", url, keyPrefix: "jobs" },
} satisfies { namespace: string; driver: DriverConfig };

export const emails = new BunQueue<{ to: string }>("emails", options);
