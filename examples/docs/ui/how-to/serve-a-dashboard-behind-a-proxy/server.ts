import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const namespace = "my-app";
const jobs = new BunJobs({ namespace, publishEvents: true });
jobs.define("send-email", async () => "sent");
await jobs.start();

// Only you, for now. Behind a trusted proxy, req.ip is
// the visitor's address, not the proxy's.
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);

// Both under /admin, the prefix the proxy forwards.
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});
const ui = jobsUi({ api, basePath: "/admin/jobs" });

// Believe X-Forwarded-* only from a proxy on this machine.
const app = new BunHttpAdapter(3000, { trustProxy: "loopback" });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
api.websocket?.attach(app);
await app.listen(3000);
console.log("Listening on http://localhost:3000/admin/jobs");
