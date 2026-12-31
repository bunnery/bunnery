import { AuthGuard, AuthModule } from "@bunnery/nest/auth";
import { SecurityModule } from "@bunnery/nest/security";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { auth } from "./auth";
import { NotesController } from "./notes.controller";
import { NotesService } from "./notes.service";

@Module({
  imports: [
    AuthModule.forRoot({ auth }),
    SecurityModule.forRoot({
      policy: { lists: [{ ip: "203.0.113.7", action: "block" }] },
    }),
  ],
  controllers: [NotesController],
  providers: [NotesService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
