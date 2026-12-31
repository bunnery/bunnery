import process from "node:process";
import type { DriverConfig } from "@bunnery/jobs";
import { BunQueue } from "@bunnery/jobs";

// The app's own database.
const url =
  process.env.DATABASE_URL ?? "postgres://user:password@127.0.0.1:5432/app";

export const options = {
  namespace: "my-app",
  driver: {
    type: "sql",
    url,
    // Its tables sit in a schema of their own: jobs.app_jobs, …
    schema: "jobs",
    tablePrefix: "app_",
  },
} satisfies { namespace: string; driver: DriverConfig };

export const invoices = new BunQueue<{ order: number }>("invoices", options);
