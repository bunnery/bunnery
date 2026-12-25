/**
 * The application built with `SecurityModule.forRootAsync()`: its factory
 * injects `PartnersConfigService` and returns `partners` with the rest.
 */
import { SecurityModule } from "@bunnery/nest/security";
import { Module } from "@nestjs/common";
import { OpenController } from "./open.controller";
import { PartnersConfigModule } from "./partners-config.module";
import { PartnersConfigService } from "./partners-config.service";
import { TokenController } from "./token.controller";
import { TransfersController } from "./transfers.controller";

@Module({
  imports: [
    SecurityModule.forRootAsync({
      imports: [PartnersConfigModule],
      inject: [PartnersConfigService],
      useFactory: (config: PartnersConfigService) => ({
        policy: {},
        logger: () => {},
        partners: config.partners,
      }),
    }),
  ],
  controllers: [TokenController, TransfersController, OpenController],
})
export class AsyncAppModule {}
