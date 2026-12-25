/**
 * Text outside a request: an e-mail's subject, in the customer's language.
 * The instance comes from `@InjectI18n()`, and the language is waited for,
 * since a sent e-mail cannot show a fallback and change later.
 */
import type { I18n } from "@bunnery/i18n";
import { InjectI18n } from "@bunnery/nest/i18n";
import { Injectable } from "@nestjs/common";
import { MAIL } from "../../helpers/messages";

@Injectable()
export class MailService {
  constructor(@InjectI18n() private readonly i18n: I18n) {}

  /** The shipping e-mail's subject for `order`, in `locale`. */
  async shippedSubject(order: string, locale: string): Promise<string> {
    await this.i18n.ready(locale);
    return this.i18n.forLocale(locale).t(MAIL.subject, { order });
  }
}
