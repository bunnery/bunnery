/** The mailer: imports nothing, since `I18nModule` is global by default. */
import { Module } from "@nestjs/common";
import { MailService } from "./mail.service";

@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
