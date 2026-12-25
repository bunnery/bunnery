/** Two parts of one app, each with keys of its own. */
import { Module } from "@nestjs/common";
import { TeamAModule } from "../team-a/team-a.module";
import { TeamBModule } from "../team-b/team-b.module";

@Module({ imports: [TeamAModule, TeamBModule] })
export class TeamsAppModule {}
