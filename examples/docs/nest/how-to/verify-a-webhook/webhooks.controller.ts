import type { BunRequest } from "@kingsleyweb/bun-nest";
import type { RawBodyRequest } from "@nestjs/common";
import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { Buffer } from "node:buffer";
import { WebhooksService } from "./webhooks.service";

@Controller("webhooks")
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Post("payments")
  @HttpCode(200)
  payment(
    @Req() req: RawBodyRequest<BunRequest>,
    @Headers("x-signature") signature = "",
  ) {
    const body = req.rawBody ?? Buffer.alloc(0);
    if (!this.webhooks.verify(body, signature)) {
      throw new UnauthorizedException("Bad signature");
    }
    return { received: true };
  }
}
