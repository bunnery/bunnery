/** The same application, its options built by a factory with injection. */
import { I18nModule } from "@bunnery/nest/i18n";
import { Module } from "@nestjs/common";
import { i18n } from "../../helpers/messages";
import { BasketModule } from "../basket/basket.module";
import { SettingsModule } from "../settings/settings.module";
import { SettingsService } from "../settings/settings.service";

@Module({
  imports: [
    I18nModule.forRootAsync({
      imports: [SettingsModule],
      inject: [SettingsService],
      useFactory: (settings: SettingsService) => ({
        i18n,
        cookie: settings.languageCookie,
      }),
    }),
    BasketModule,
  ],
})
export class AsyncAppModule {}
