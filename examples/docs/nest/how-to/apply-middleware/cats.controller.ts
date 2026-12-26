import { Controller, Get, Param, Post } from "@nestjs/common";

@Controller("cats")
export class CatsController {
  @Get()
  list() {
    return ["Tom", "Felix"];
  }

  @Get(":id")
  one(@Param("id") id: string) {
    return { id };
  }

  @Post()
  add() {
    return { added: true };
  }
}
