import { Controller, Get } from "@nestjs/common";

@Controller("users")
export class UsersController {
  @Get("me")
  me() {
    return { name: "Ada" };
  }

  @Get("login")
  login() {
    return { form: "sign in" };
  }
}
