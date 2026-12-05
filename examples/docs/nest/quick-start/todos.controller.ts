import type { Todo } from "./todos.interface";
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
} from "@nestjs/common";
import { CreateTodoDto } from "./todos.dto";
import { TodosService } from "./todos.service";

@Controller("todos")
export class TodosController {
  constructor(private readonly todos: TodosService) {}

  @Get()
  list(): Todo[] {
    return this.todos.list();
  }

  @Get(":id")
  one(@Param("id", ParseIntPipe) id: number): Todo {
    return this.todos.find(id);
  }

  @Post()
  add(@Body() body: CreateTodoDto): Todo {
    return this.todos.add(body.title);
  }
}
