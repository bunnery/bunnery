/** The prices behind the cached route, and the marker every reply carries. */
import type { Price } from "./streams.interface";
import { Injectable } from "@nestjs/common";

/** A word each reply holds, so the example can tell whether it went out in plain text. */
export const MARKER = "plaintext-marker-for-the-example";

@Injectable()
export class PricesService {
  /** How many times a price was read. */
  reads = 0;

  /** The price of `sku`. */
  price(sku: string): Price {
    this.reads += 1;
    return { sku, cents: 1999, read: this.reads };
  }
}
