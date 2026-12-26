import { BunQueue } from "@bunnery/jobs";

export const options = {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;

export const videos = new BunQueue<{ file: string }>("videos", options);
