import { memoryDriver } from "@bunnery/cache";
import { BunCacheModule } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { PricesController } from "./prices.controller";
import { PricesService } from "./prices.service";

const cache = BunCacheModule.forRoot({ driver: memoryDriver() });

@Module({
  imports: [cache],
  controllers: [PricesController],
  providers: [PricesService],
})
export class AppModule {}
