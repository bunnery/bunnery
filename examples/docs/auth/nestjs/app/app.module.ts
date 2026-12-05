import { AuthGuard, AuthModule } from "@kingsleyweb/bun-nest/auth";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { createAuth } from "../auth";
import { DatabaseModule } from "../database/database.module";
import { DatabaseService } from "../database/database.service";
import { AppController } from "./app.controller";

@Module({
  imports: [
    AuthModule.forRootAsync({
      imports: [DatabaseModule],
      inject: [DatabaseService],
      useFactory: (database: DatabaseService) => ({
        auth: createAuth(database.sql),
      }),
    }),
  ],
  controllers: [AppController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
