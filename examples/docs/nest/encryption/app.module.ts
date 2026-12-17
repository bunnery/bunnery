import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { AnswersController } from "./answers.controller";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;

@Module({
  imports: [EncryptionModule.forRoot({ keys })],
  controllers: [AnswersController],
})
export class AppModule {}
