import { SecurityModule } from "@bunnery/nest/security";
import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { PARTNERS } from "./partners.service";
import { TokenController } from "./token.controller";

@Module({
  imports: [SecurityModule.forRoot({ policy: {}, partners: PARTNERS })],
  controllers: [OrdersController, TokenController],
})
export class AppModule {}
