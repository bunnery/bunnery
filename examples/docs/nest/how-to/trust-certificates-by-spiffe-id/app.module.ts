import { Module } from "@nestjs/common";
import { PartnersController } from "./partners.controller";
import { PartnersService } from "./partners.service";
import { RegistryGuard } from "./registry.guard";

@Module({
  controllers: [PartnersController],
  providers: [PartnersService, RegistryGuard],
})
export class AppModule {}
