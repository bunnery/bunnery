import type { Price } from "./prices.interface";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Inject, Injectable } from "@nestjs/common";
import type { Cache } from "cache-manager";

const list = new Map([
  ["bread", 2.5],
  ["milk", 1.2],
]);

@Injectable()
export class PricesService {
  private lookups = 0;

  // The same cache-manager calls as before.
  constructor(@Inject(CACHE_MANAGER) private readonly cache: Cache) {}

  find(item: string): Promise<Price> {
    return this.cache.wrap(`price:${item}`, () => this.lookUp(item), 60_000);
  }

  private async lookUp(item: string): Promise<Price> {
    await Bun.sleep(300); // the slow part: a database
    this.lookups += 1;
    return { item, price: list.get(item) ?? 0, lookups: this.lookups };
  }
}
