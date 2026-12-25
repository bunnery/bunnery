/** Team A: an `EncryptionModule` of its own, with `global: false`, so no other part of the app uses its keys. */
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { KEY_PAIRS } from "../keys/keys.service";
import { TeamAController } from "./team-a.controller";

@Module({
  imports: [
    EncryptionModule.forRoot({
      keys: KEY_PAIRS.teamA.privateKey,
      global: false,
    }),
  ],
  controllers: [TeamAController],
})
export class TeamAModule {}
