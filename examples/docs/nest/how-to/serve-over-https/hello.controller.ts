import type { BunRequest } from "@bunnery/nest";
import { Controller, Get, Req } from "@nestjs/common";

@Controller()
export class HelloController {
  @Get("hello")
  hello(@Req() request: BunRequest) {
    const { protocol, secure } = request;
    return { protocol, secure };
  }
}
