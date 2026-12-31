import { Throttle } from "@bunnery/nest";
import {
  Body,
  Controller,
  HttpCode,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { LoginDto } from "./login.dto";

@Controller("login")
export class LoginController {
  /** Only failed sign-ins count toward the limit. */
  @Throttle({ default: { skipSuccessfulRequests: true } })
  @Post()
  @HttpCode(200)
  signIn(@Body() body: LoginDto) {
    if (body.password !== "correct horse") {
      throw new UnauthorizedException("Wrong password");
    }
    return { welcome: true };
  }
}
