import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });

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
  // Your name and logo, first in the dashboard's header.
  brand: {
    name: "Acme",
    logo: "/brand/logo.svg", // a path on this site
    logoDark: "/brand/logo-dark.svg", // under a dark scheme
    homeUrl: "/", // where the logo links
  },
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
// Your app serves the images itself.
app.get("/brand/:file", async (req, res) => {
  const file = req.params.file;
  if (file !== "logo.svg" && file !== "logo-dark.svg") {
    res.sendStatus(404);
    return;
  }
  await res.sendFile(`${import.meta.dir}/${file}`);
});

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
