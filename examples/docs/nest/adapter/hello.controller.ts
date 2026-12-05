import type { BunRequest } from "@kingsleyweb/bun-common";
import { Body, Controller, Get, Post, Req } from "@nestjs/common";

@Controller()
export class HelloController {
  @Get("hello")
  hello(@Req() request: BunRequest) {
    return { path: request.path, from: request.ip };
  }

  @Post("notes")
  note(@Body() body: { text: string }) {
    return { saved: body.text.length };
  }
}
