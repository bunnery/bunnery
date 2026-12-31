import type { BunRequest } from "@bunnery/nest";
import { BunCacheInterceptor, CacheTTL } from "@bunnery/nest/cache";
import { Controller, Get, Req, UseInterceptors } from "@nestjs/common";
import { IGNORED_COOKIES } from "./cookies.service";

let runs = 0;

/** A page for each visitor: stored once per session cookie. */
@Controller("account")
@UseInterceptors(
  BunCacheInterceptor.with({
    varyBy: ["cookie"],
    ignoreCookies: IGNORED_COOKIES,
  }),
)
@CacheTTL(60_000)
export class AccountController {
  @Get()
  account(@Req() req: BunRequest) {
    runs++;
    const session = req.cookies?.session;
    return { for: typeof session === "string" ? session : "nobody", run: runs };
  }
}
