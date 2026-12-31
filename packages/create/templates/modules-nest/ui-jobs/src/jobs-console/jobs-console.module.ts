import { Module } from "@nestjs/common";
import { BunJobsApiModule } from "@bunnery/nest/jobs";
import { ADMIN_PATHS, operatorOf } from "../admin/admin.service";
import { AppAuthService } from "../auth/auth.service";
import { JobsConsoleService } from "./jobs-console.service";

/**
 * The jobs console at `/admin/jobs`, over @bunnery/jobs' management API at
 * `/admin/jobs-api` (@bunnery/nest's `BunJobsApiModule`, on the app's jobs
 * context): the queues, their jobs, the workers and the schedules. The
 * users `SECURITY_OWNERS` names may use it; anyone else signed in is
 * answered 403, and a request without a session 401.
 */
@Module({
  imports: [
    BunJobsApiModule.forRootAsync({
      inject: [AppAuthService],
      useFactory: (auth: AppAuthService) => ({
        basePath: ADMIN_PATHS.jobsApi,
        authorize: async (req) => {
          const who = await operatorOf(auth.auth, req);
          if (who === "operator") return true;
          return who === "signed-out"
            ? {
                allow: false,
                status: 401,
                reason: "sign in to use the jobs API",
              }
            : {
                allow: false,
                status: 403,
                reason: "not one of SECURITY_OWNERS",
              };
        },
      }),
    }),
  ],
  providers: [JobsConsoleService],
})
export class JobsConsoleModule {}
