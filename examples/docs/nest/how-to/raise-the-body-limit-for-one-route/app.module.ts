import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import { requestParsing } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { ImportController } from "./import.controller";

const bigBody = requestParsing({
  parseBody: { maxContentLength: "5mb" },
});

@Module({ controllers: [ImportController] })
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(bigBody).forRoutes("import");
  }
}
