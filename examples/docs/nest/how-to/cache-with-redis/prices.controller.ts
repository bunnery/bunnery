import type { Cache } from "@bunnery/nest/cache";
import {
  BunCacheInterceptor,
  CacheTags,
  CacheTTL,
  InjectCache,
} from "@bunnery/nest/cache";
import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseInterceptors,
} from "@nestjs/common";
import { PricesService } from "./prices.service";

@Controller("prices")
@UseInterceptors(BunCacheInterceptor)
export class PricesController {
  constructor(
    private readonly prices: PricesService,
    @InjectCache() private readonly cache: Cache,
  ) {}

  @Get(":item")
  @CacheTTL(60_000)
  @CacheTags("prices")
  find(@Param("item") item: string) {
    return this.prices.find(item);
  }

  @Post("sale")
  @HttpCode(200)
  async sale() {
    this.prices.sale();
    await this.cache.invalidateTags(["prices"]);
    return { sale: true };
  }
}
