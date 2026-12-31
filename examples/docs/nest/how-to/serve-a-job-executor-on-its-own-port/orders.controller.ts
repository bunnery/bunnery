import { Controller, Get } from "@nestjs/common";

@Controller("orders")
export class OrdersController {
  @Get()
  list() {
    return [{ id: 1, total: 42 }];
  }
}
