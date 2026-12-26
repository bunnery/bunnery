import { SecurityModule } from "@bunnery/nest/security";
import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { PARTNERS } from "./partners.service";

@Module({
  imports: [SecurityModule.forRoot({ policy: {}, partners: PARTNERS })],
  controllers: [OrdersController],
})
export class AppModule {}
