import { StandardValidationModule } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { LobbyGateway } from "./lobby.gateway";
import { RoomsController } from "./rooms.controller";

@Module({
  imports: [StandardValidationModule],
  controllers: [RoomsController],
  providers: [LobbyGateway],
})
export class AppModule {}
