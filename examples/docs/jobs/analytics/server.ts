import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

// Counting is on by default: nothing to switch on.
const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });

// Every third email fails its first attempt, then succeeds.
jobs.define<{ n: number }>(
  "email",
  async (job) => {
    await Bun.sleep(10); // pretend to send it
    // attemptsMade counts this attempt too: 1 on the first.
    if (job.data.n % 3 === 0 && job.attemptsMade === 1) {
      throw new Error("the mail server said: try later");
    }
  },
  { attempts: 2, backoff: { type: "fixed", delay: 100 } },
);
await jobs.start();

for (let n = 1; n <= 30; n++) {
  await jobs.now("email", { n });
}

// Wait for the emails, and for the counts: they are
// written once a second.
const queue = jobs.queue("jobs");
while ((await queue.count("completed")) < 30) {
  await Bun.sleep(100);
}
await Bun.sleep(1500);

// The analytics are read through the management API.
const authorize = (req: BunRequest) =>
  req.getHeader("authorization") === "Bearer let-me-in";
const api = createJobsApi({ jobs, basePath: "/admin/jobs", authorize });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
await app.listen(3000);
console.log("Listening on http://localhost:3000/admin/jobs");
