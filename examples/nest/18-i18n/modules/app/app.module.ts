/** The application: the module with a cookie and the error texts. */
import { I18nModule } from "@bunnery/nest/i18n";
import { Module } from "@nestjs/common";
import { i18n, PROBLEMS } from "../../helpers/messages";
import { BasketModule } from "../basket/basket.module";
import { MailModule } from "../mail/mail.module";

@Module({
  imports: [
    I18nModule.forRoot({ i18n, cookie: "lang", problems: PROBLEMS }),
    BasketModule,
    MailModule,
  ],
})
export class AppModule {}
