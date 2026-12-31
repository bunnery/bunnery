import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { OrderNotFoundFilter } from "./order-not-found.filter";
import { OrdersController } from "./orders.controller";

@Module({
  controllers: [OrdersController],
  providers: [{ provide: APP_FILTER, useClass: OrderNotFoundFilter }],
})
export class AppModule {}
