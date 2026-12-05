import { memoryDriver } from "@kingsleyweb/bun-cache";
import { BunCacheModule } from "@kingsleyweb/bun-nest/cache";
import { Module } from "@nestjs/common";
import { PricesController } from "./prices.controller";
import { PricesService } from "./prices.service";

@Module({
  imports: [
    BunCacheModule.forRoot({
      driver: memoryDriver(),
      ttl: 60_000, // keep a result for one minute
    }),
  ],
  controllers: [PricesController],
  providers: [PricesService],
})
export class AppModule {}
