import type { Price } from "./prices.interface";
import { Controller, Get, Param } from "@nestjs/common";
import { PricesService } from "./prices.service";

@Controller("prices")
export class PricesController {
  constructor(private readonly prices: PricesService) {}

  @Get(":item")
  find(@Param("item") item: string): Promise<Price> {
    return this.prices.find(item);
  }
}
