import { Injectable } from "@nestjs/common";

@Injectable()
export class PricesService {
  /** Prices in cents, by item. */
  private readonly cents = new Map([
    ["apple", 300],
    ["pear", 450],
  ]);

  /** A slow lookup, as a real database would be. */
  async find(item: string) {
    await Bun.sleep(100);
    return { item, cents: this.cents.get(item) ?? 0 };
  }

  /** Takes ten percent off every price. */
  sale() {
    for (const [item, cents] of this.cents) {
      this.cents.set(item, Math.round(cents * 0.9));
    }
  }
}
