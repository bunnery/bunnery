/** The partner routes, their registry and the gateway. */
import { Module } from "@nestjs/common";
import { PartnersController } from "./partners.controller";
import { PartnerEventsGateway } from "./partners.gateway";
import { RegistryGuard } from "./partners.guard";
import { PartnersRegistry } from "./partners.service";

@Module({
  controllers: [PartnersController],
  providers: [PartnersRegistry, RegistryGuard, PartnerEventsGateway],
})
export class PartnersModule {}
