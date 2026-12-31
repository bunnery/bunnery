import { BunJobs } from "@bunnery/jobs";

// The jobs this service names when it is written.
export interface Jobs {
  welcome: { data: { to: string }; result: string };
}

export const jobs = new BunJobs<Jobs>({
  namespace: "my-app",
  driver: { type: "memory" },
});
jobs.define("welcome", (job) => `welcomed ${job.data.to}`);
