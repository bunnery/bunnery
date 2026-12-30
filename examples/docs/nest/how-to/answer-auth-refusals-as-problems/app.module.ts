import { AuthGuard, AuthModule } from "@bunnery/nest/auth";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AdminController } from "./admin.controller";
import { auth } from "./auth";

@Module({
  // "problem": refuse as @bunnery/auth's requireSession() does.
  imports: [AuthModule.forRoot({ auth, refusals: "problem" })],
  controllers: [AdminController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
