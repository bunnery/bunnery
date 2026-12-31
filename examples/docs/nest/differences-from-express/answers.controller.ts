import type { BunRequest, BunResponse } from "@bunnery/nest";
import { Buffer } from "node:buffer";
import { Controller, Get, Req, Res } from "@nestjs/common";

@Controller()
export class AnswersController {
  @Get("text")
  text() {
    return "Hello";
  }

  @Get("bytes")
  bytes() {
    return Buffer.from("Hello");
  }

  @Get("query")
  query(@Req() request: BunRequest) {
    return request.query;
  }

  @Get("cookie")
  cookie(@Res({ passthrough: true }) res: BunResponse) {
    res.cookie("theme", "dark");
    return "set";
  }
}
