import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { docsRouter } from "@bunnery/common/lib/docs";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
const isAdmin = (req: BunRequest) =>
  req.getHeader("authorization") === "Bearer let-me-in";

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: isAdmin,
  docs: {
    title: "My app's jobs API",
    description: "Queues, jobs and workers.",
  },
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
// A viewer for the jobs API's document, at a path of your own.
app.use(
  "/admin/docs",
  docsRouter({
    openapi: () => api.openapi(),
    viewer: { openapi: "scalar" },
    authorize: (req, res, next) =>
      isAdmin(req) ? next() : res.status(403).end(),
  }),
);
await app.listen(3000);
console.log("Listening on http://localhost:3000");
