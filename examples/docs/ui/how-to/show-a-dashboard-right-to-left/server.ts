import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { messages } from "./messages";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});

// English, Arabic and Hebrew. With more than one language and the
// default locale, "auto", the header shows a language picker.
const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  locales: ["en", "ar", "he"],
  messages,
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
