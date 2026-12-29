import type { BunResponse } from "@bunnery/nest";
import { Controller, Get, Res } from "@nestjs/common";

const PRODUCTS = [
  { id: 1, name: "Red umbrella", price: 1500 },
  { id: 2, name: "Blue umbrella", price: 2500 },
];

@Controller("products")
export class ProductsController {
  // Tagged by the adapter's etag option.
  @Get()
  list() {
    return PRODUCTS;
  }

  // An answer that changes on every request: no tag for it.
  @Get("now")
  now(@Res({ passthrough: true }) res: BunResponse) {
    res.setEtag(false);
    return { at: new Date().toISOString() };
  }
}
