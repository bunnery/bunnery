import type { z } from "zod";
import { Describe, Validate } from "@bunnery/nest";
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from "@nestjs/common";
import { NewUser, Problem, User, UserParams } from "./users.dto";

const users: z.infer<typeof User>[] = [{ id: 1, name: "Ada" }];

@Controller("users")
export class UsersController {
  @Get(":id")
  @Validate({ params: UserParams, responses: { 200: User, 404: Problem } })
  @Describe({ summary: "Read one user", errors: ["NOT_FOUND"] })
  one(@Param("id") id: number) {
    const user = users.find((one) => one.id === id);
    if (!user) {
      const message = "No such user";
      throw new NotFoundException({ message, code: "NOT_FOUND" });
    }
    return user;
  }

  @Post()
  @Validate({ body: NewUser, responses: { 201: User } })
  @Describe({ summary: "Add a user" })
  add(@Body() body: z.infer<typeof NewUser>) {
    const user = { id: users.length + 1, name: body.name };
    users.push(user);
    return user;
  }
}
