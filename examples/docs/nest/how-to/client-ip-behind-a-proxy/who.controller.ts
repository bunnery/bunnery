import type { BunRequest } from "@bunnery/nest";
import { Controller, Get, Ip, Req } from "@nestjs/common";

@Controller()
export class WhoController {
  @Get("whoami")
  whoami(@Ip() ip: string, @Req() request: BunRequest) {
    return { ip, client: request.clientAddress };
  }
}
