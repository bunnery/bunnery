import type { Cache } from "@bunnery/nest/cache";
import { InjectCache } from "@bunnery/nest/cache";
import { Injectable } from "@nestjs/common";

@Injectable()
export class RatesService {
  /** How many times the slow lookup ran. */
  lookups = 0;

  constructor(@InjectCache() private readonly cache: Cache) {}

  async rate(currency: string): Promise<number> {
    const key = `rate:${currency}`;
    const cached = await this.cache.get(key);
    if (typeof cached === "number") return cached;

    this.lookups++;
    const rate = currency === "eur" ? 0.92 : 1;
    await this.cache.set(key, rate, { ttl: 60_000 });
    return rate;
  }
}
