import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";

// Where the dashboard is served: another origin.
const dashboard = "http://localhost:3000";

const namespace = "my-app";
const jobs = new BunJobs({ namespace, publishEvents: true });
await jobs.queue("mail").add("welcome", { to: "ada@example.com" });

// Signed in when the session cookie says so. Your app's
// own sign-in replaces this.
const refused = { allow: false, status: 401 } as const;
const signedIn = (req: BunRequest) => {
  const cookies = new Bun.CookieMap(req.get("cookie") ?? "");
  return cookies.get("session") === "ada" || refused;
};

const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: signedIn,
  // 1. Let the dashboard's page read the answers.
  cors: { origin: [dashboard], credentials: true },
  // 2. Let it make changes, and nobody else.
  csrf: { header: "X-Jobs-CSRF", allowedOrigins: [dashboard] },
  // 3. Let it open the live-updates socket.
  websocket: { allowedOrigins: [dashboard] },
});

const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
api.websocket?.attach(app);

// Opening /sign-in signs your browser in, then opens the
// dashboard.
app.get("/sign-in", (_req, res) => {
  res.setHeader("Set-Cookie", "session=ada; Path=/; HttpOnly");
  res.redirect(`${dashboard}/jobs`);
});

await app.listen(4000);
console.log("API on http://localhost:4000/jobs-api");
