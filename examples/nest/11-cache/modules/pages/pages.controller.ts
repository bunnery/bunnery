/** Cached pages, and how a cookie on the request changes what is stored. */
import type { BunRequest } from "@bunnery/common";
import type { Page, VisitorPage } from "./pages.interface";
import { BunCacheInterceptor, CacheTTL } from "@bunnery/nest/cache";
import { Controller, Get, Header, Req, UseInterceptors } from "@nestjs/common";
import { IGNORED_COOKIES, PagesService } from "./pages.service";

/** Shared pages: only the analytics cookies are ignored; any other makes the request a session. */
@Controller("pages")
@UseInterceptors(BunCacheInterceptor.with({ ignoreCookies: IGNORED_COOKIES }))
@CacheTTL(60_000)
export class PagesController {
  constructor(
    /** Counts the runs. */
    private readonly pages: PagesService,
  ) {}

  /** The home page. */
  @Get("home")
  home(): Page {
    return { run: this.pages.run("home") };
  }

  /** The news page. */
  @Get("news")
  news(): Page {
    return { run: this.pages.run("news") };
  }
}

/** A page per session: the key varies on the cookie, read without the ignored ones. */
@Controller("account")
@UseInterceptors(
  BunCacheInterceptor.with({
    varyBy: ["cookie"],
    ignoreCookies: IGNORED_COOKIES,
  }),
)
@CacheTTL(60_000)
export class AccountController {
  constructor(
    /** Counts the runs. */
    private readonly pages: PagesService,
  ) {}

  /** The signed-in visitor's account page. */
  @Get()
  show(@Req() request: BunRequest): VisitorPage {
    return {
      for:
        typeof request.cookies?.session === "string"
          ? request.cookies.session
          : "nobody",
      run: this.pages.run("account"),
    };
  }
}

/** The answer's own `Vary: Cookie`: stored once per cookie value. */
@Controller("greeting")
@UseInterceptors(BunCacheInterceptor)
@CacheTTL(60_000)
export class GreetingController {
  constructor(
    /** Counts the runs. */
    private readonly pages: PagesService,
  ) {}

  /** Greets the visitor by the `name` cookie. */
  @Get()
  @Header("Vary", "Cookie")
  hello(@Req() request: BunRequest): VisitorPage {
    return {
      for:
        typeof request.cookies?.name === "string"
          ? request.cookies.name
          : "stranger",
      run: this.pages.run("greeting"),
    };
  }
}
