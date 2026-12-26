import { Controller, Get } from "@nestjs/common";

const products = Array.from({ length: 200 }, (_, i) => ({
  id: i + 1,
  name: `Product ${i + 1}`,
  inStock: i % 3 !== 0,
}));

@Controller()
export class ProductsController {
  @Get("products")
  list() {
    return products; // about 9 KB of JSON
  }

  @Get("health")
  health() {
    return { ok: true }; // 11 bytes
  }
}
