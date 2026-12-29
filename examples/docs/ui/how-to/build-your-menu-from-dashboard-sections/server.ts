import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
// A runner, so the Runners section has something to show.
jobs.runner({
  id: "nightly-report",
  file: new URL("./report.ts", import.meta.url),
  schedule: "0 2 * * *", // every night at 02:00
});
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});

// The dashboard's stylesheet, scoped to it, from the package.
const css = Bun.resolveSync("@bunnery/ui/jobs/mount.css", import.meta.dir);

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.get("/jobs.css", async (_req, res) => {
  await res.sendFile(css);
});
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });
const page = `${import.meta.dir}/index.html`;
app.get("/admin/jobs{/*rest}", async (_req, res) => {
  await res.sendFile(page);
});

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
