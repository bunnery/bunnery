import type { BunRouter } from "@bunnery/common";
import type { JobsApi } from "@bunnery/jobs";
import type { OnModuleInit } from "@nestjs/common";
import type { SignInRedirect } from "../admin/admin.interface";
import type { Auth } from "../auth/auth.interface";
import { authorizeUi } from "@bunnery/auth/authorize/ui";
import { createLogger } from "@bunnery/common";
import { InjectJobsApi } from "@bunnery/nest/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { Inject, Injectable } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { ADMIN_PATHS, AdminService } from "../admin/admin.service";
import { AppAuthService } from "../auth/auth.service";
import { env } from "../env";

/**
 * Serves the jobs console at `/admin/jobs` on `router`, over @bunnery/jobs'
 * management API, which `JobsConsoleModule` mounts at `/admin/jobs-api`.
 */
export function installJobsConsole(
  router: BunRouter,
  auth: Auth,
  api: JobsApi,
  signIn: SignInRedirect,
): void {
  const ui = jobsUi({
    api,
    basePath: ADMIN_PATHS.jobs,
    // The page for any signed-in user; the API decides what they see in it.
    authorize: authorizeUi(auth, [{ allow: ["*"] }]),
    unauthorized: signIn,
    logger: createLogger({ level: env.LOG_LEVEL, name: "jobs-ui" }),
  });
  router.use(ui.basePath, ui.router);
}

/** The jobs console's page, put on the app's router as it starts. */
@Injectable()
export class JobsConsoleService implements OnModuleInit {
  constructor(
    @Inject(AppAuthService) private readonly auth: AppAuthService,
    @Inject(AdminService) private readonly admin: AdminService,
    @InjectJobsApi() private readonly api: JobsApi,
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
  ) {}

  /** Mounts the console's page. */
  onModuleInit(): void {
    installJobsConsole(
      this.host.httpAdapter.getInstance<BunRouter>(),
      this.auth.auth,
      this.api,
      this.admin.signIn,
    );
  }
}
