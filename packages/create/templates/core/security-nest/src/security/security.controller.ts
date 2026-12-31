import { Controller, Post, UnauthorizedException } from "@nestjs/common";
import { Validate } from "@bunnery/nest";
import { SecurityProfile } from "@bunnery/nest/security";
import { InvalidDto, ProblemDto } from "../app.dto";
import { LoginDto } from "./security.dto";

/** `POST /login`, the route the policy's `login` limit counts. */
@Controller()
export class LoginController {
  /** A stub: `bun create bunnery --base nest --with auth` makes an app with real sign-in. */
  @Post("login")
  @SecurityProfile("login")
  @Validate({ body: LoginDto, responses: { 400: InvalidDto, 401: ProblemDto } })
  login(): never {
    throw new UnauthorizedException({ error: "Sign-in is not set up yet." });
  }
}
