import { mountAuth } from "@kingsleyweb/bun-auth";
import { authorizeJobsApi } from "@kingsleyweb/bun-auth/authorize/jobs";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { BunJobs, createJobsApi } from "@kingsleyweb/bun-jobs";
import { auth } from "./auth";

const jobs = new BunJobs({
  namespace: "my-app",
  publishEvents: true,
});
jobs.define("welcome", () => "sent");
// One job waiting, so the "jobs" queue has something in it.
await jobs.now("welcome", {}, { delay: 60_000 });

// Who may do what.
const authorize = authorizeJobsApi(auth, [
  // Everyone signed in may look.
  { allow: ["queues.list", "queues.read"] },
  // Admins may do everything.
  { roles: ["admin"], allow: ["*"] },
]);

const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize,
});

const app = new BunHttpAdapter();
mountAuth(app, auth);
app.use(api.basePath, api.router);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
