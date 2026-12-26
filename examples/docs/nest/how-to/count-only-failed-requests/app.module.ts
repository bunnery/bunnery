import {
  BunThrottlerGuard,
  BunThrottlerModule,
  StandardValidationModule,
} from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { trackerOf } from "./accounts.service";
import { LoginController } from "./login.controller";
import { ReportsController } from "./reports.controller";

@Module({
  imports: [
    BunThrottlerModule.forRoot({
      throttlers: [{ limit: 3, ttl: "15m" }],
      getTracker: trackerOf,
    }),
    StandardValidationModule,
  ],
  controllers: [LoginController, ReportsController],
  providers: [{ provide: APP_GUARD, useClass: BunThrottlerGuard }],
})
export class AppModule {}
