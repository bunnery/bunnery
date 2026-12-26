import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });

// Every welcome email fails, so there is something to watch.
const worker = jobs.worker("emails", async () => {
  throw new Error("The mail server refused the message");
});
void worker.run();
setInterval(() => void jobs.queue("emails").add("welcome", {}), 1000);

const authorize = (req: BunRequest) =>
  req.getHeader("authorization") === "Bearer let-me-in";
const api = createJobsApi({ jobs, basePath: "/admin/jobs", authorize });

const app = new BunHttpAdapter();
api.websocket!.attach(app);
app.use(api.basePath, api.router);
await app.listen(3000);
console.log("Listening on http://localhost:3000/admin/jobs");
