import { Module } from "@nestjs/common";
import { KeysService } from "./keys.service";
import { SignatureGuard } from "./signature.guard";
import { WebhooksController } from "./webhooks.controller";

@Module({
  controllers: [WebhooksController],
  providers: [KeysService, SignatureGuard],
})
export class AppModule {}
