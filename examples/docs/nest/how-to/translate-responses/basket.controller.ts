import type { LocaleText } from "@bunnery/i18n";
import { Locale, Text } from "@bunnery/nest/i18n";
import { Controller, Get, NotFoundException, Param } from "@nestjs/common";
import { BASKET } from "./messages";

@Controller("basket")
export class BasketController {
  @Get()
  show(@Locale() locale: string, @Text() text: LocaleText) {
    return { locale, items: text.t(BASKET.items, { count: 2 }) };
  }

  @Get(":id")
  find(@Param("id") basket: string): never {
    throw new NotFoundException({
      code: "BASKET_NOT_FOUND",
      title: "Basket not found",
      detail: `There is no basket ${basket}`,
      basket,
    });
  }
}
