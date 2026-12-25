/** Team A's encrypted route, opened with team A's own keys. */
import type { TeamANote, TeamASaved } from "./team-a.interface";
import { Encrypted } from "@bunnery/nest/encryption";
import { Body, Controller, Post } from "@nestjs/common";

@Controller("team-a")
export class TeamAController {
  /** Answers which team opened the request. */
  @Post()
  @Encrypted()
  save(@Body() body: TeamANote): TeamASaved {
    return { team: "a", text: body.text };
  }
}
