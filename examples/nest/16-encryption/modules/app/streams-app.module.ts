/** The application for the streaming example: the keys, a cache and the routes. */
import type { DynamicModule } from "@nestjs/common";
import { memoryDriver } from "@bunnery/cache";
import { BunCacheModule } from "@bunnery/nest/cache";
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { StreamsModule } from "../streams/streams.module";

@Module({})
export class StreamsAppModule {
  /** The app over the private keys `keys`. */
  static forRoot(keys: string): DynamicModule {
    return {
      module: StreamsAppModule,
      imports: [
        EncryptionModule.forRoot({ keys }),
        BunCacheModule.forRoot({ driver: memoryDriver(), sweepInterval: 0 }),
        StreamsModule,
      ],
    };
  }
}
