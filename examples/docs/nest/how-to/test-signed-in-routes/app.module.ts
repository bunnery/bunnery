import { AuthGuard, AuthModule } from "@bunnery/nest/auth";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { auth } from "./auth";
import { NotesController } from "./notes.controller";

@Module({
  imports: [AuthModule.forRoot({ auth })],
  controllers: [NotesController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
