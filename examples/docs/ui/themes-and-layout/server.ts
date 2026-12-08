import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { BunJobs, createJobsApi } from "@kingsleyweb/bun-jobs";
import { jobsUi } from "@kingsleyweb/bun-ui/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
jobs.define<{ to: string }>("send-email", async (job) => {
  await Bun.sleep(1000);
  return `sent to ${job.data.to}`;
});
await jobs.start({ concurrency: 1 });
for (const to of ["ada@example.com", "grace@example.com", "alan@example.com"]) {
  await jobs.now("send-email", { to });
}

const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});
const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  title: "Acme jobs",
  // Your colours, for either scheme. Leave a token out to keep its colour.
  theme: {
    mode: "system",
    light: { accent: "#0f766e", focus: "#0f766e" },
    dark: { accent: "#2dd4bf", accentContrast: "#04201c", bg: "#0b1220" },
  },
  // Where the content sits on a wide screen, and how wide it may grow.
  layout: { align: "left", maxWidth: 960 },
  // Print the UI's warnings plainly, such as a colour pair that is hard to read.
  logger: (event) => console.log(`${event.level}: ${event.message}`),
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
api.websocket?.attach(app);
await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
