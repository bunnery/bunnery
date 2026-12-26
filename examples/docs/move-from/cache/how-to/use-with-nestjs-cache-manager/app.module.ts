import { createCache, sqliteDriver } from "@bunnery/cache";
import { toKeyvStore } from "@bunnery/cache/keyv";
import { CacheModule } from "@nestjs/cache-manager";
import { Module } from "@nestjs/common";
import { PricesController } from "./prices.controller";
import { PricesService } from "./prices.service";

// A cache of its own for the store: Nest closes it when the app stops.
const cache = createCache({
  driver: sqliteDriver({ path: "cache.sqlite" }),
});

@Module({
  imports: [
    CacheModule.register({
      stores: [toKeyvStore(cache)],
      ttl: 60_000,
    }),
  ],
  controllers: [PricesController],
  providers: [PricesService],
})
export class AppModule {}
