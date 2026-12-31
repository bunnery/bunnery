import type { UserDto } from "./users.dto";
import { Injectable, NotFoundException } from "@nestjs/common";

/** The users. In memory here; your database in an app. */
@Injectable()
export class UsersService {
  readonly #users = new Map<string, UserDto>([["1", { id: "1", name: "Ada" }]]);

  find(id: string): UserDto {
    const found = this.#users.get(id);
    if (found === undefined) throw new NotFoundException();
    return found;
  }

  rename(id: string, name: string): UserDto {
    const renamed = { ...this.find(id), name };
    this.#users.set(id, renamed);
    return renamed;
  }
}
