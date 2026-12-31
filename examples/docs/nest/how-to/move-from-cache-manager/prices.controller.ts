import {
  BunCacheInterceptor,
  CacheKey,
  CacheTTL,
  NoCache,
} from "@bunnery/nest/cache";
import { Controller, Get, Param, UseInterceptors } from "@nestjs/common";
import { RatesService } from "./rates.service";

let listed = 0;

@Controller()
@UseInterceptors(BunCacheInterceptor)
export class PricesController {
  constructor(private readonly rates: RatesService) {}

  @Get("prices")
  @CacheKey("all-prices")
  @CacheTTL(30_000)
  list() {
    listed++;
    return { bread: 2.5, milk: 1.2, listed };
  }

  @Get("rates/:currency")
  @NoCache()
  async rate(@Param("currency") currency: string) {
    const rate = await this.rates.rate(currency);
    return { currency, rate, lookups: this.rates.lookups };
  }
}
