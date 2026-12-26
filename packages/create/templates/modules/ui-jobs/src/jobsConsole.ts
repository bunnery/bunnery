import type { BunHttpAdapter } from "@bunnery/common";
import type { BunJobs } from "@bunnery/jobs";
import type { SignInRedirect } from "./admin";
import type { Auth } from "./auth";
import type { AppJobs } from "./jobs";
import { authorizeUi } from "@bunnery/auth/authorize/ui";
import { createLogger } from "@bunnery/common";
import { createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { ADMIN_PATHS, operatorOf } from "./admin";
import { env } from "./env";

/**
 * Serves the jobs console at `/admin/jobs`, over @bunnery/jobs' management
 * API at `/admin/jobs-api`: the queues, their jobs, the workers and the
 * schedules. The users `SECURITY_OWNERS` names may use it; anyone else
 * signed in is answered 403, and a request without a session 401.
 */
export function installJobsConsole(
  app: BunHttpAdapter,
  auth: Auth,
  jobs: BunJobs<AppJobs>,
  signIn: SignInRedirect,
): void {
  const api = createJobsApi({
    // `createJobsApi` takes an untyped context for now
    // (https://github.com/bunnery/bunnery/issues/1434); the cast goes once it
    // takes any job map.
    jobs: jobs as unknown as BunJobs,
    basePath: ADMIN_PATHS.jobsApi,
    authorize: async (req) => {
      const who = await operatorOf(auth, req);
      if (who === "operator") return true;
      return who === "signed-out"
        ? { allow: false, status: 401, reason: "sign in to use the jobs API" }
        : { allow: false, status: 403, reason: "not one of SECURITY_OWNERS" };
    },
  });
  app.use(api.basePath, api.router);

  const ui = jobsUi({
    api,
    basePath: ADMIN_PATHS.jobs,
    // The page for any signed-in user; the API decides what they see in it.
    authorize: authorizeUi(auth, [{ allow: ["*"] }]),
    unauthorized: signIn,
    logger: createLogger({ level: env.LOG_LEVEL, name: "jobs-ui" }),
  });
  app.use(ui.basePath, ui.router);
}
