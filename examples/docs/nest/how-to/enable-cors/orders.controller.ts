import { Body, Controller, Get, Post } from "@nestjs/common";

@Controller("orders")
export class OrdersController {
  @Get()
  list() {
    return [{ id: 1, item: "bread" }];
  }

  @Post()
  add(@Body() body: { item: string }) {
    return { id: 2, item: body.item };
  }
}
