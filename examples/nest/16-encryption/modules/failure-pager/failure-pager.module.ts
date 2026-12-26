/** The failure pager: BunJobsLiveModule, built from injected configuration. */
import type { FailurePagerConfig } from "./failure-pager.interface";
import type { JobsLivePosition } from "@bunnery/jobs/api/contract";
import type { DynamicModule } from "@nestjs/common";
import { createEncryptor } from "@bunnery/encryption";
import { BunJobsLiveModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import {
  FAILURE_PAGER_CONFIG,
  FailurePagerService,
} from "./failure-pager.service";

/** Provides the configuration, as a `ConfigModule` would. */
@Module({})
class PagerConfigModule {
  /** Holds `config` under {@link FAILURE_PAGER_CONFIG}. */
  static forRoot(config: FailurePagerConfig): DynamicModule {
    return {
      module: PagerConfigModule,
      providers: [{ provide: FAILURE_PAGER_CONFIG, useValue: config }],
      exports: [FAILURE_PAGER_CONFIG],
    };
  }
}

@Module({})
export class FailurePagerModule {
  /** The pager, from `config`, resuming after `resumeFrom` when given. */
  static forRoot(
    config: FailurePagerConfig,
    resumeFrom?: JobsLivePosition,
  ): DynamicModule {
    return {
      module: FailurePagerModule,
      imports: [
        BunJobsLiveModule.forRootAsync({
          imports: [PagerConfigModule.forRoot(config)],
          inject: [FAILURE_PAGER_CONFIG],
          useFactory: ({ url, publicKey, token }: FailurePagerConfig) => ({
            url,
            encryptor: createEncryptor({ publicKeys: publicKey }),
            // Bun's WebSocket sends headers, which `authorize` reads.
            createSocket: (socketUrl, protocols) =>
              new WebSocket(socketUrl, {
                protocols: [...protocols],
                headers: { authorization: `Bearer ${token}` },
              }),
            resumeFrom,
          }),
        }),
      ],
      providers: [FailurePagerService],
      exports: [FailurePagerService],
    };
  }
}
