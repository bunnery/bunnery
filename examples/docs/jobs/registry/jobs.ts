import { BunJobs } from "@bunnery/jobs";

// One registry for the whole app. In memory here.
export const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});

// Each kind of job, its handler and its defaults, once.
jobs.define<{ to: string }>(
  "sendWelcome",
  async (job) => {
    console.log(`Welcome sent to ${job.data.to}`);
  },
  { attempts: 3 },
);

jobs.define("cleanUp", async () => {
  console.log("Cleaned up");
});
