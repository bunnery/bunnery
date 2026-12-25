import { AuthGuard, AuthModule } from "@bunnery/nest/auth";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { createAuth } from "../auth";
import { AppController } from "./app.controller";

@Module({
  imports: [AuthModule.forRoot({ auth: createAuth() })],
  controllers: [AppController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
