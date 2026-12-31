import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import type { JobsApiAuthorize } from "@bunnery/jobs";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
await jobs.queue("emails").add("welcome", { to: "ada@example.com" });

// Who is signed in, and their role. Your app's own sign-in
// replaces this cookie.
const roles: Record<string, "viewer" | "admin"> = {
  "grace-token": "viewer",
  "ada-token": "admin",
};
const roleOf = (req: BunRequest) => {
  const cookies = new Bun.CookieMap(req.get("cookie") ?? "");
  return roles[cookies.get("session") ?? ""];
};

// Everyone signed in may look; only admins may change.
const authorize: JobsApiAuthorize = (req, { mutation }) => {
  const role = roleOf(req);
  if (role === undefined) return { allow: false, status: 401 };
  return role === "admin" || !mutation;
};

const api = createJobsApi({ jobs, basePath: "/admin/jobs-api", authorize });
const ui = jobsUi({ api, basePath: "/admin/jobs" });

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);
app.use(ui.basePath, ui.router);
// Opening /sign-in/grace-token signs your browser in as Grace.
app.get("/sign-in/:token", (req, res) => {
  const value = `session=${req.params.token}`;
  res.setHeader("Set-Cookie", `${value}; Path=/; HttpOnly`);
  res.redirect("/admin/jobs/queues/emails");
});

await app.listen(3000);
console.log("Open http://localhost:3000/sign-in/grace-token");
