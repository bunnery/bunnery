import { memoryDriver } from "@bunnery/cache";
import { BunCacheModule } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { PricesController } from "./prices.controller";
import { RatesService } from "./rates.service";

@Module({
  imports: [BunCacheModule.forRoot({ driver: memoryDriver() })],
  controllers: [PricesController],
  providers: [RatesService],
})
export class AppModule {}
