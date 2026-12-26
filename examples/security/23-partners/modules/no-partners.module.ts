/**
 * A mistake on purpose: `PartnerGuard` on a route while `SecurityModule`
 * has no `partners`. The guarded route answers an error rather than let a
 * call through.
 */
import { SecurityModule } from "@bunnery/nest/security";
import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";

@Module({
  imports: [SecurityModule.forRoot({ policy: {}, logger: () => {} })],
  controllers: [OrdersController],
})
export class NoPartnersModule {}
