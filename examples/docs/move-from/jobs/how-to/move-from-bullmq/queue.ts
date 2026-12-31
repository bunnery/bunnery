import { BunQueue } from "@bunnery/jobs";

export interface Email {
  to: string;
}

// BullMQ's `connection` and `prefix` become one store
// and a namespace. With Redis, as BullMQ used:
// driver: { type: "redis", url: process.env.REDIS_URL }
export const options = {
  namespace: "my-app",
  driver: { type: "file", root: "./jobs-data" },
} as const;

export const emails = new BunQueue<Email>("emails", options);
