import { Controller, Get, NotFoundException, Redirect } from "@nestjs/common";

@Controller()
export class AccountController {
  @Get("account")
  account() {
    return { name: "Ada", email: "ada@example.com" };
  }

  // A redirect: an interceptor's map() never sees one.
  @Get("old-account")
  @Redirect("/account", 301)
  oldAccount() {}

  // A redirect a bug sends away from the site.
  @Get("leave")
  @Redirect("https://evil.example.com/", 302)
  leave() {}

  @Get("missing")
  missing() {
    throw new NotFoundException("No such page");
  }
}
