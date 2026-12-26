import { Module } from "@nestjs/common";
import { BunCacheModule } from "@bunnery/nest/cache";
import { SquaresController } from "./cache.controller";
import { cacheDriver, SquaresService } from "./cache.service";

/**
 * A cache on @bunnery/nest's `BunCacheModule`, injected with
 * `@InjectCache()` anywhere in the app, and `GET /squares/:n` answering from
 * it. The module closes the cache in `onApplicationShutdown`, once the
 * server has stopped.
 */
@Module({
  imports: [
    BunCacheModule.forRootAsync({
      isGlobal: true,
      useFactory: () => ({
        driver: cacheDriver(),
        namespace: "app",
        ttl: 60_000,
      }),
    }),
  ],
  controllers: [SquaresController],
  providers: [SquaresService],
})
export class AppCacheModule {}
