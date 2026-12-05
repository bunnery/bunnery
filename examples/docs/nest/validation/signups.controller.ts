import { Body, Controller, Post } from "@nestjs/common";
import { SignupDto } from "./signups.dto";

@Controller("signups")
export class SignupsController {
  @Post()
  create(@Body() body: SignupDto) {
    return { welcome: body.email, nextYear: body.age + 1 };
  }
}
