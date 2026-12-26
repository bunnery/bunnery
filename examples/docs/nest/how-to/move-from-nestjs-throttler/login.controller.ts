import { SkipThrottle, Throttle } from "@bunnery/nest";
import { Controller, Get, HttpCode, Post } from "@nestjs/common";

@Controller()
export class LoginController {
  @Throttle({ default: { limit: 2, ttl: "1m" } })
  @Post("login")
  @HttpCode(200)
  login() {
    return { signedIn: true };
  }

  @Get("prices")
  prices() {
    return { bread: 2.5 };
  }

  @SkipThrottle()
  @Get("health")
  health() {
    return { ok: true };
  }
}
