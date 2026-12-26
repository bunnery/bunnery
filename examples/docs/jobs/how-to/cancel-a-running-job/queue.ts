import { BunQueue } from "@bunnery/jobs";

// One SQLite file, so two programs share the jobs.
export const options = {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;

export const exports = new BunQueue<{ rows: number }>("exports", options);
