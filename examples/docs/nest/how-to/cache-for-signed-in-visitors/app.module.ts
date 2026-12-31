import { memoryDriver } from "@bunnery/cache";
import { BunCacheModule } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { AccountController } from "./account.controller";
import { HomeController } from "./pages.controller";

@Module({
  imports: [BunCacheModule.forRoot({ driver: memoryDriver() })],
  controllers: [HomeController, AccountController],
})
export class AppModule {}
