import { BunQueue } from "@bunnery/jobs";
import type { Email } from "./mailer";

// Both programs reach the jobs through this folder.
export const options = {
  namespace: "my-app",
  driver: { type: "file", root: "./jobs-data" },
} as const;

export const emails = new BunQueue<Email>("emails", options);
