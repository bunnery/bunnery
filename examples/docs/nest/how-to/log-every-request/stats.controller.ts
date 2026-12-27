import { Controller, Get, NotFoundException, Param } from "@nestjs/common";
import { counts } from "./request-log";

@Controller()
export class StatsController {
  @Get("books/:id")
  book(@Param("id") id: string) {
    if (id !== "1") throw new NotFoundException("No such book");
    return { id, title: "The Hobbit" };
  }

  @Get("stats")
  stats() {
    return Object.fromEntries(counts);
  }
}
