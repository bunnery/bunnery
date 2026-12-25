/** An encrypted route, for an app that is not served by `BunHttpAdapter`. */
import { Encrypted } from "@bunnery/nest/encryption";
import { Controller, Post } from "@nestjs/common";

@Controller("orders")
@Encrypted()
export class SealedOrdersController {
  @Post()
  create(): { created: true } {
    return { created: true };
  }
}
