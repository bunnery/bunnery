import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Ip,
  Post,
} from "@nestjs/common";
import { TodosService } from "./todos.service";

@Controller("todos")
export class TodosController {
  constructor(private readonly todos: TodosService) {}

  @Post()
  add(@Body() body: { title?: string }) {
    if (!body.title) throw new BadRequestException("A title is required");
    return this.todos.add(body.title);
  }

  @Get("whoami")
  whoami(@Ip() ip: string) {
    return { ip };
  }
}
