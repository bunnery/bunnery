import { Module } from "@nestjs/common";
import { AnswersController } from "./answers.controller";

@Module({ controllers: [AnswersController] })
export class AppModule {}
