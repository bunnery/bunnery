import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { DocumentsController } from "./documents.controller";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;

@Module({
  imports: [EncryptionModule.forRoot({ keys })],
  controllers: [DocumentsController],
})
export class AppModule {}
