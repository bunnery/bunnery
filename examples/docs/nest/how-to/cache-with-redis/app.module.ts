import { redisDriver } from "@bunnery/cache";
import { BunCacheModule } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { PricesController } from "./prices.controller";
import { PricesService } from "./prices.service";

const local = "redis://localhost:6379";

@Module({
  imports: [
    BunCacheModule.forRootAsync({
      useFactory: () => ({
        driver: redisDriver({ url: Bun.env.REDIS_URL ?? local }),
        namespace: "my-app",
        timeout: 500,
      }),
    }),
  ],
  controllers: [PricesController],
  providers: [PricesService],
})
export class AppModule {}
