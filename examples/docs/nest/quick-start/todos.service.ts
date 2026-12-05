import type { Todo } from "./todos.interface";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

const first: Todo = { id: 1, title: "Buy bread" };

@Injectable()
export class TodosService {
  private readonly todos: Todo[] = [first];

  list(): Todo[] {
    return this.todos;
  }

  find(id: number): Todo {
    const todo = this.todos.find((one) => one.id === id);
    if (!todo) throw new NotFoundException(`No todo ${id}`);
    return todo;
  }

  add(title: string | undefined): Todo {
    if (!title) {
      throw new BadRequestException("title is required");
    }
    const todo = { id: this.todos.length + 1, title };
    this.todos.push(todo);
    return todo;
  }
}
