import { Controller, HttpCode, Post } from "@nestjs/common";

@Controller()
export class LoginController {
  @Post("login")
  @HttpCode(200)
  login() {
    return "Welcome!";
  }
}
