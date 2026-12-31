import { Body, Controller, Post } from "@nestjs/common";
import { AnnounceDto } from "./announce.dto";
import { LobbyGateway } from "./lobby.gateway";

@Controller("announcements")
export class RoomsController {
  constructor(private readonly lobby: LobbyGateway) {}

  @Post()
  announce(@Body() body: AnnounceDto) {
    this.lobby.announce(body.room, body.text);
    return { sent: body.room };
  }
}
