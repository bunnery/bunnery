import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
} from "@nestjs/common";
import { OrderNotFoundError } from "./order-not-found.error";

@Controller("orders")
export class OrdersController {
  @Get(":id")
  one(@Param("id") id: string) {
    if (id === "1") return { id, total: 9.99 };
    if (id === "broken") throw new Error("database is down");
    throw new OrderNotFoundError(id);
  }

  @Post()
  add(@Body() body: { total?: number }) {
    if (typeof body.total !== "number") {
      throw new BadRequestException("total must be a number");
    }
    return { added: body.total };
  }
}
