import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const token = process.env.SCALER_TOKEN;
if (!token) {
  // Else "Bearer undefined" would be let in.
  throw new Error("SCALER_TOKEN is not set");
}
const expected = Buffer.from(`Bearer ${token}`);

const jobs = new BunJobs({
  namespace: "my-app",
  driver: {
    type: "sql",
    url: process.env.JOBS_URL ?? "sqlite://jobs.db",
  },
});

// Read-only, figures only: no job, payload or worker.
// queues.list serves /demand, every queue in one scrape.
const scalerApi = createJobsApi({
  jobs,
  basePath: "/scaler",
  readOnly: true,
  actions: ["queues.list", "queues.read"],
  authorize: (req) => {
    const sent = Buffer.from(req.getHeader("authorization") ?? "");
    return sent.length === expected.length && timingSafeEqual(sent, expected);
  },
});

const app = new BunHttpAdapter();
app.use(scalerApi.basePath, scalerApi.router);
await app.listen(3000, "127.0.0.1");
console.log("Listening on http://127.0.0.1:3000");
