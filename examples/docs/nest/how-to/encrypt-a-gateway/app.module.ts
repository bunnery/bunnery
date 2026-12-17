import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { SupportGateway } from "./support.gateway";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;

@Module({
  imports: [EncryptionModule.forRoot({ keys })],
  providers: [SupportGateway],
})
export class AppModule {}
