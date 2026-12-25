/** Signed webhooks: the controller, its guard and the partner's keys. */
import { Module } from "@nestjs/common";
import { WebhooksController } from "./webhooks.controller";
import { SignatureGuard } from "./webhooks.guard";
import { WebhookKeys } from "./webhooks.service";

@Module({
  controllers: [WebhooksController],
  providers: [WebhookKeys, SignatureGuard],
  exports: [WebhookKeys],
})
export class WebhooksModule {}
