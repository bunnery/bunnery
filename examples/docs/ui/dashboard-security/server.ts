import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

// Stand-in sign-in: a real app reads its session here.
const signedIn = (req: BunRequest) => req.cookies?.session === "ada";

// The API's check guards the data: every read and every change.
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: (req) => signedIn(req),
});

// The page's check guards only the page and its files.
const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  authorize: () => true,
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
