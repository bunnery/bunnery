import { Module } from "@nestjs/common";
import { WhoController } from "./who.controller";

@Module({ controllers: [WhoController] })
export class AppModule {}
