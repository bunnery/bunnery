import type { Price } from "./prices.interface";
import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { ChangePriceDto } from "./prices.dto";
import { PricesService } from "./prices.service";

@Controller("prices")
export class PricesController {
  constructor(private readonly prices: PricesService) {}

  @Get(":item")
  find(@Param("item") item: string): Promise<Price> {
    return this.prices.find(item);
  }

  @Put()
  async change(@Body() body: ChangePriceDto) {
    await this.prices.change(body.item, body.price);
    return { changed: body.item };
  }
}
