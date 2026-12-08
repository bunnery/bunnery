import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { BunJobs, createJobsApi } from "@kingsleyweb/bun-jobs";
import { jobsUi } from "@kingsleyweb/bun-ui/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });

// Your app's own sign-in decides this. Here: a demo cookie.
const signedIn = (req: BunRequest) => req.cookies?.session === "demo-session";

// 401 means "not signed in"; the dashboard sends those to the sign-in page.
const mustSignIn = (req: BunRequest) =>
  signedIn(req) || { allow: false, status: 401 as const };

// The API guards the data...
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: signedIn,
});
// ...and the dashboard guards its page, sending visitors to /login.
const ui = jobsUi({
  api,
  basePath: "/admin/jobs",
  authorize: mustSignIn,
  unauthorized: { redirectTo: "/login" },
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);

// A stand-in sign-in page: it signs you in and sends you back.
app.get("/login", (req, res) => {
  const back = typeof req.query.returnTo === "string" ? req.query.returnTo : "";
  // Only go back inside the dashboard, never to another site.
  const target = back.startsWith("/admin/jobs") ? back : "/admin/jobs";
  res.cookie("session", "demo-session", { httpOnly: true, sameSite: "lax" });
  res.redirect(target);
});

await app.listen(3000);
console.log("Open http://localhost:3000/admin/jobs");
