/** Team B: an `EncryptionModule` of its own, with `global: false`, so no other part of the app uses its keys. */
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { KEY_PAIRS } from "../keys/keys.service";
import { TeamBController } from "./team-b.controller";

@Module({
  imports: [
    EncryptionModule.forRoot({
      keys: KEY_PAIRS.teamB.privateKey,
      global: false,
    }),
  ],
  controllers: [TeamBController],
})
export class TeamBModule {}
