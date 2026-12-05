import type { Price } from "./prices.interface";
import { Cacheable, CacheEvict } from "@kingsleyweb/bun-nest/cache";
import { Injectable } from "@nestjs/common";

const list = new Map([
  ["bread", 2.5],
  ["milk", 1.2],
]);

@Injectable()
export class PricesService {
  private lookups = 0;

  @Cacheable({ key: (item: string) => `price:${item}` })
  async find(item: string): Promise<Price> {
    await Bun.sleep(300); // the slow part: a database
    this.lookups += 1;
    const price = list.get(item) ?? 0;
    return { item, price, lookups: this.lookups };
  }

  @CacheEvict({ key: (item: string) => `price:${item}` })
  async change(item: string, price: number): Promise<void> {
    await Bun.sleep(100); // saving takes a while too
    list.set(item, price);
  }
}
