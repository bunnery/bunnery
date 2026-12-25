/** The basket: answers in the reader's language, errors included. */
import type { LocaleText } from "@bunnery/i18n";
import type { BunRequest } from "@bunnery/common";
import type { BasketView } from "./basket.interface";
import { Locale, Text } from "@bunnery/nest/i18n";
import { Controller, Get, NotFoundException, Param, Req } from "@nestjs/common";
import { BASKET } from "../../helpers/messages";

@Controller("basket")
export class BasketController {
  /** The reader's language and the basket's text in it. */
  @Get()
  show(@Locale() locale: string, @Text() text: LocaleText): BasketView {
    return { locale, items: text.t(BASKET.items, { count: 2 }) };
  }

  /** A basket that does not exist: an error answer with a `code`, translated by the module. */
  @Get(":id")
  find(@Param("id") _id: string, @Req() request: BunRequest): never {
    throw new NotFoundException({
      code: "BASKET_NOT_FOUND",
      title: "Basket not found",
      detail: `No basket is at ${request.path}`,
      instance: request.path,
    });
  }
}
