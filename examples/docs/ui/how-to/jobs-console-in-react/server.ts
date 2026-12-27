import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const namespace = "my-app";
const jobs = new BunJobs({ namespace, publishEvents: true });
jobs.define<{ to: string }>("send-email", async (job) => {
  await Bun.sleep(1000);
  return `sent to ${job.data.to}`;
});
await jobs.start({ concurrency: 1 });
await jobs.now("send-email", { to: "ada@example.com" });

// Only you, on this computer, for now.
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);

// The API the dashboard reads. No jobsUi(): your React
// app draws the dashboard itself.
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});

// The dashboard's stylesheet, scoped to it, from the package.
const sheet = "@bunnery/ui/jobs/mount.css";
const css = Bun.resolveSync(sheet, import.meta.dir);

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.get("/jobs.css", async (_req, res) => {
  await res.sendFile(css);
});
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });
// Your React app's page, for every address it routes.
const page = `${import.meta.dir}/index.html`;
app.get("/admin", async (_req, res) => {
  await res.sendFile(page);
});
app.get("/admin/jobs{/*rest}", async (_req, res) => {
  await res.sendFile(page);
});

await app.listen(3000);
console.log("Open http://localhost:3000/admin");
