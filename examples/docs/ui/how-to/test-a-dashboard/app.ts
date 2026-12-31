import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

// Your app, built in a function so a test can make its own.
export function makeApp() {
  const jobs = new BunJobs({ namespace: "my-app", publishEvents: true });
  // Signed in when the session cookie says so.
  const signedIn = (req: BunRequest) => {
    const cookies = new Bun.CookieMap(req.get("cookie") ?? "");
    return (
      cookies.get("session") === "ada" ||
      ({ allow: false, status: 401 } as const)
    );
  };
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs-api",
    authorize: signedIn,
  });
  const ui = jobsUi({
    api,
    basePath: "/admin/jobs",
    authorize: signedIn,
    unauthorized: { redirectTo: "/login" },
    brand: { name: "Acme" },
  });
  const app = new BunHttpAdapter();
  app.use(api.basePath, api.router);
  app.use(ui.basePath, ui.router);
  return { app, jobs };
}
