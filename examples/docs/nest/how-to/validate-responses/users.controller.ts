import { reply, Validate } from "@bunnery/nest";
import { Controller, Get, Param } from "@nestjs/common";
import { z } from "zod";

/** What the app keeps about a user, secrets included. */
const rows = new Map([
  ["1", { id: "1", name: "Ada", passwordHash: "x1y2z3" }],
  ["2", { id: "2", name: "", passwordHash: "a1b2c3" }],
]);

/** What a caller may see of a user. */
const User = z.object({ id: z.string(), name: z.string().min(1) });

/** The answers this route may give, by status. */
const responses = {
  200: User,
  404: z.object({ error: z.literal("No such user") }),
} as const;

@Controller("users")
export class UsersController {
  @Validate({
    responses,
    responseValidation: "error",
    responseOutput: "parsed",
  })
  @Get(":id")
  find(@Param("id") id: string) {
    const row = rows.get(id);
    if (!row) {
      return reply<typeof responses>(404, { error: "No such user" });
    }
    return reply<typeof responses>(200, row);
  }
}
