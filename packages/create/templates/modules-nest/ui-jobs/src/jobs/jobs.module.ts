import { Module } from "@nestjs/common";
import { BunJobsModule } from "@bunnery/nest/jobs";
import { JobsController } from "./jobs.controller";
import { WelcomeDto } from "./jobs.dto";
import { WelcomeQueue } from "./jobs.interface";
import { JobsService, jobsDriver } from "./jobs.service";

/**
 * Background jobs on @bunnery/nest's `BunJobsModule`: one context for the
 * app, the `jobs` queue (each job's data checked against its schema, tried
 * up to three times), the worker running `sendWelcome`, and the two routes.
 * The module starts the worker when the app starts, drains it when the app
 * closes, then closes the context in `onApplicationShutdown`.
 */
@Module({
  imports: [
    BunJobsModule.forRootAsync({
      useFactory: () => ({
        namespace: "app",
        driver: jobsDriver(),
        // The jobs console shows the jobs' events live.
        publishEvents: true,
      }),
    }),
    BunJobsModule.registerQueue({
      name: WelcomeQueue,
      options: {
        schema: { data: WelcomeDto },
        defaultJobOptions: { attempts: 3 },
      },
    }),
  ],
  controllers: [JobsController],
  providers: [JobsService],
})
export class JobsModule {}
