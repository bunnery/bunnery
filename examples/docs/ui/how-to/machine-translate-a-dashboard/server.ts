import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { translator } from "./translator";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
const fromThisComputer = (req: BunRequest) =>
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: fromThisComputer,
});

// Welsh is not one of the dashboard's languages: the
// translator fills it in, once per message.
const i18n = createI18n({
  locales: ["en", "cy"],
  translate: translator,
  limits: { charactersPerDay: 200_000 },
});

const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  i18n,
  machineTranslation: "on-demand", // the default: what screens show
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
