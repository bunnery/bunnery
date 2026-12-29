import type { SearchDto } from "./search.dto";
import { ValidBody, Validate } from "@bunnery/nest";
import { Controller, QueryMethod } from "@nestjs/common";
import { search } from "./search.dto";

const PRODUCTS = [
  { name: "red umbrella", price: 1500 },
  { name: "blue umbrella", price: 2500 },
  { name: "red raincoat", price: 6000 },
];

@Controller("products")
export class ProductsController {
  // QUERY /products/search: a read, so it may be retried and cached, whose
  // question travels in the body.
  @QueryMethod("search")
  @Validate({ body: search })
  search(@ValidBody() asked: SearchDto) {
    return PRODUCTS.filter(
      (product) =>
        asked.words.every((word) => product.name.includes(word)) &&
        product.price <= (asked.maxPrice ?? Infinity),
    );
  }
}
