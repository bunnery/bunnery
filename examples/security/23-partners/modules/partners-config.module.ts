/** Provides and exports `PartnersConfigService`, for `forRootAsync()` to inject. */
import { Module } from "@nestjs/common";
import { PartnersConfigService } from "./partners-config.service";

@Module({
  providers: [PartnersConfigService],
  exports: [PartnersConfigService],
})
export class PartnersConfigModule {}
