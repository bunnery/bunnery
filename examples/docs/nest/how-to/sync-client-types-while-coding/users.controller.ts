import type { UserDto } from "./users.dto";
import { Validate } from "@bunnery/nest";
import { Controller, Get, Param } from "@nestjs/common";
import { user } from "./users.dto";

@Controller("users")
export class UsersController {
  @Get(":id")
  @Validate({ responses: { 200: user } })
  find(@Param("id") id: string): UserDto {
    return { id, name: "Ada" };
  }
}
