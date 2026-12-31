import type { BunRequest } from "@bunnery/common";
import type { Job } from "@bunnery/jobs";
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const namespace = "demo";
const driver = new MemoryDriver();
// Two services over one store, as two deployments would be.
const jobs = new BunJobs({
  namespace,
  driver,
  service: "api",
  publishEvents: true,
});
const mailer = new BunJobs({
  namespace,
  driver,
  service: "mailer",
  publishEvents: true,
});

async function until(done: () => Promise<boolean>) {
  while (!(await done())) await Bun.sleep(20);
}

// --- emails: one job in each state ---------------------------
const emails = jobs.queue("emails");
let finishDigest = () => {};
const digestHeld = new Promise<void>((resolve) => {
  finishDigest = resolve;
});
type Email = Job<{ to: string }>;
const send = jobs.worker(
  "emails",
  async (job: Email) => {
    await job.log(`sending to ${job.data.to}`);
    if (job.name === "bounce")
      throw new Error(`Mailbox unavailable: ${job.data.to}`);
    if (job.name === "digest") await digestHeld; // runs until the demo stops
    return `sent to ${job.data.to}`;
  },
  { concurrency: 1, name: "send" },
);
void send.run();

await emails.add("welcome", { to: "ada@example.com" });
await emails.add("welcome", { to: "grace@example.com" });
await emails.add("bounce", { to: "old@example.com" }, { attempts: 1 }); // dead
await emails.add(
  "bounce",
  { to: "moved@example.com" },
  { attempts: 3, backoff: 3_600_000 },
); // retrying in an hour
await until(async () => {
  const counts = await emails.count();
  return counts.completed === 2 && counts.dead === 1 && counts.failed === 1;
});
await emails.add("digest", { to: "team@example.com" }); // active
await until(async () => (await emails.count()).active === 1);
await emails.add("welcome", { to: "alan@example.com" }); // waiting behind it
await emails.add("welcome", { to: "barbara@example.com" });
await emails.add("reminder", { to: "ada@example.com" }, { delay: 3_600_000 }); // delayed

// --- webhooks: a delivery every 3 s, and a paused worker -----
const webhooks = jobs.queue("webhooks");
void jobs
  .worker("webhooks", () => ({ status: 204 }), { name: "deliver" })
  .run();
const paused = mailer.worker("webhooks", () => ({ status: 204 }), {
  name: "deliver",
});
void paused.run();
await paused.pause();
const ticker = setInterval(() => {
  void webhooks.add("deliver", { url: "https://hooks.example.com/orders" });
}, 3_000);

// --- a runner, every night -----------------------------------
jobs.runner({
  id: "nightly-report",
  file: new URL("./report.ts", import.meta.url),
  schedule: "0 2 * * *",
});

// --- the API and the dashboard -------------------------------
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});
const ui = jobsUi({ api, basePath: "/admin/jobs" });
const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.use(ui.basePath, ui.router);
await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");

process.on("SIGINT", () => {
  clearInterval(ticker);
  finishDigest();
  void Promise.all([jobs.close(), mailer.close()]).then(() => process.exit(0));
});
