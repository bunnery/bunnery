import { BunQueue } from "@bunnery/jobs";

// The queue the upkeep jobs wait in, kept in a database
// every process on this machine opens.
export const jobs = {
  namespace: "security",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;

// What one run reports.
export interface UpkeepReport {
  feeds: { id: string; ok: boolean; entries: number }[];
  rolledUp: number;
}

type Data = object;
export const upkeep = new BunQueue<Data, UpkeepReport>("upkeep", jobs);
