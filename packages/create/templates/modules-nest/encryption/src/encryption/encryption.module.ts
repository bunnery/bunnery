import { Module } from "@nestjs/common";
import { EncryptionModule } from "@bunnery/nest/encryption";
import { env } from "../env";
import { EncryptionController } from "./encryption.controller";

/**
 * End-to-end encryption on @bunnery/nest's `EncryptionModule`, with the
 * private keys `ENCRYPTION_PRIVATE_KEYS` holds: `GET /encryption-keys`
 * answers the public key a client encrypts with, and `POST /secure/echo`
 * takes only encrypted requests and answers encrypted. Anyone between the
 * client and the app (a proxy, a request log) sees ciphertext.
 */
@Module({
  imports: [EncryptionModule.forRoot({ keys: env.ENCRYPTION_PRIVATE_KEYS })],
  controllers: [EncryptionController],
})
export class AppEncryptionModule {}
