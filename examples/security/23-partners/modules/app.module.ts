/**
 * The example application's module: `SecurityModule.forRoot()` with the
 * partner verification as `partners`, and the two controllers.
 */
import { SecurityModule } from "@bunnery/nest/security";
import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { PARTNERS } from "./partners.service";
import { TokenController } from "./token.controller";

@Module({
  imports: [
    SecurityModule.forRoot({
      policy: {},
      logger: () => {},
      partners: PARTNERS,
    }),
  ],
  controllers: [OrdersController, TokenController],
})
export class AppModule {}
