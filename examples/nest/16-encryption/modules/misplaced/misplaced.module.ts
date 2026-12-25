/** The misplaced `@Encrypted()`, beside an `EncryptionModule`. */
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { KEY_PAIRS } from "../keys/keys.service";
import { MisplacedService } from "./misplaced.service";

@Module({
  imports: [EncryptionModule.forRoot({ keys: KEY_PAIRS.main.privateKey })],
  providers: [MisplacedService],
})
export class MisplacedModule {}
