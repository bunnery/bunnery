import { BunCacheInterceptor, CacheTTL } from "@bunnery/nest/cache";
import { Controller, Get, UseInterceptors } from "@nestjs/common";
import { IGNORED_COOKIES } from "./cookies.service";

let runs = 0;

/** A page that is the same for everybody. */
@Controller("home")
@UseInterceptors(BunCacheInterceptor.with({ ignoreCookies: IGNORED_COOKIES }))
@CacheTTL(60_000)
export class HomeController {
  @Get()
  home() {
    runs++;
    return { page: "home", run: runs };
  }
}
