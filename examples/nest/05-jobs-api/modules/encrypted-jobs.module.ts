/**
 * The jobs management API with its live events encrypted:
 * `BunJobsApiModule.forRootAsync()` injects the `BunJobs` context and the
 * `EncryptionModule`'s `DECRYPTOR`, and gives the socket that decryptor.
 */
import type { Decryptor } from "@bunnery/encryption/server";
import type { DynamicModule } from "@nestjs/common";
import type { EncryptedJobsOptions } from "./encrypted-jobs.interface";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { DECRYPTOR, EncryptionModule } from "@bunnery/nest/encryption";
import { BunJobsApiModule, BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";

@Module({})
export class EncryptedJobsModule {
  /** The app over `keys`. */
  static forRoot({ keys }: EncryptedJobsOptions): DynamicModule {
    return {
      module: EncryptedJobsModule,
      imports: [
        BunJobsModule.forRoot({
          namespace: "examples-nest-encrypted-socket",
          driver: new MemoryDriver(),
          publishEvents: true,
          logger: false,
        }),
        BunJobsApiModule.forRootAsync({
          imports: [EncryptionModule.forRoot({ keys })],
          inject: [BunJobs, DECRYPTOR],
          useFactory: (jobs: BunJobs, decryptor: Decryptor) => ({
            jobs,
            basePath: "/admin/jobs",
            authorize: () => true,
            websocket: { encryption: { decryptor } },
          }),
        }),
      ],
    };
  }
}
