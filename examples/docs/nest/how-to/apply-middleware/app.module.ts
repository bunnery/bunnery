import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import { Module, RequestMethod } from "@nestjs/common";
import { AuditMiddleware } from "./audit.middleware";
import { CatsController } from "./cats.controller";
import { UsersController } from "./users.controller";

@Module({ controllers: [CatsController, UsersController] })
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(AuditMiddleware)
      .exclude("users/login")
      .forRoutes({ path: "cats", method: RequestMethod.POST }, UsersController);
  }
}
