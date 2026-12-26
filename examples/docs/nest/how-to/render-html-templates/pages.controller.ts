import { Controller, Get, Query, Render } from "@nestjs/common";

@Controller()
export class PagesController {
  @Get()
  @Render("index")
  home(@Query("name") name = "visitor") {
    return { name, basket: ["bread", "milk"] };
  }
}
