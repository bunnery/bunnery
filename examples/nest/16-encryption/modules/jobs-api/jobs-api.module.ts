/** The jobs management API with an encrypted live-events socket. */
import type { BunJobs } from "@bunnery/jobs";
import type { DynamicModule } from "@nestjs/common";
import { createDecryptor } from "@bunnery/encryption/server";
import { BunJobsApiModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";

@Module({})
export class JobsApiModule {
  /**
   * The API over `jobs`, its socket encrypted with `keys`, the private keys.
   * A real app reads them from its secret store, with `forRootAsync()`.
   */
  static forRoot(jobs: BunJobs, keys: string, token: string): DynamicModule {
    return {
      module: JobsApiModule,
      imports: [
        BunJobsApiModule.forRoot({
          jobs,
          basePath: "/admin/jobs",
          // The socket is the adapter's: attached at bootstrap, ahead of the
          // app's routes.
          authorize: (req) =>
            req.getHeader("authorization") === `Bearer ${token}`,
          websocket: {
            heartbeatMs: 500,
            encryption: { decryptor: createDecryptor({ keys }) },
          },
        }),
      ],
    };
  }
}
