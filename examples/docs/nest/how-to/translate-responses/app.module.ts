import { I18nModule } from "@bunnery/nest/i18n";
import { Module } from "@nestjs/common";
import { BasketController } from "./basket.controller";
import { i18n, PROBLEMS } from "./messages";

@Module({
  imports: [I18nModule.forRoot({ i18n, cookie: "lang", problems: PROBLEMS })],
  controllers: [BasketController],
})
export class AppModule {}
