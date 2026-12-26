import { RequireCaptcha } from "@bunnery/nest/security";
import { Body, Controller, HttpCode, Post } from "@nestjs/common";

@Controller()
export class SignupController {
  @Post("signup")
  @HttpCode(200)
  @RequireCaptcha()
  signup(@Body() body: { email: string }) {
    return `Welcome, ${body.email}!`;
  }
}
