import type { BunRequest } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

export const jobs = new BunJobs({ namespace: "my-app" });
jobs.define("send-welcome", () => "sent");

export const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: (req: BunRequest) =>
    req.getHeader("authorization") === "Bearer let-me-in",
  actions: ["meta.read", "docs.read", "queues.list", "queues.read", "jobs.add"],
});

// What bun-client generate reads: the API's own OpenAPI document.
export const document = () => api.openapi();
