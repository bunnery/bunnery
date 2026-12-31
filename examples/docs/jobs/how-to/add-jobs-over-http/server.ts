import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "my-app" });
jobs.define("send-welcome", () => "sent");
jobs.define("build-report", () => "built");
jobs.define("delete-account", () => "deleted");

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: (req: BunRequest) =>
    req.getHeader("authorization") === "Bearer let-me-in",
  // An allow-list: reading queues, and adding jobs.
  actions: ["meta.read", "queues.read", "jobs.add"],
  // The only names a caller may add. delete-account is not one.
  addableNames: ["send-welcome", "build-report"],
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
await app.listen(3000);
console.log("Listening on http://localhost:3000/admin/jobs");
