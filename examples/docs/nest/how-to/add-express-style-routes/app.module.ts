import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { KeyGuard } from "./key.guard";
import { OrdersController } from "./orders.controller";

@Module({
  controllers: [OrdersController],
  // A guard for every controller route.
  providers: [{ provide: APP_GUARD, useClass: KeyGuard }],
})
export class AppModule {}
