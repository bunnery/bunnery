import { BunThrottlerGuard, BunThrottlerModule, seconds } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { LoginController } from "./login.controller";

@Module({
  imports: [
    BunThrottlerModule.forRoot({
      throttlers: [{ limit: 3, ttl: seconds(60) }],
      headers: "legacy",
    }),
  ],
  controllers: [LoginController],
  providers: [{ provide: APP_GUARD, useClass: BunThrottlerGuard }],
})
export class AppModule {}
