/** Team B's encrypted route, opened with team B's own keys. */
import type { TeamBNote, TeamBSaved } from "./team-b.interface";
import { Encrypted } from "@bunnery/nest/encryption";
import { Body, Controller, Post } from "@nestjs/common";

@Controller("team-b")
export class TeamBController {
  /** Answers which team opened the request. */
  @Post()
  @Encrypted()
  save(@Body() body: TeamBNote): TeamBSaved {
    return { team: "b", text: body.text };
  }
}
