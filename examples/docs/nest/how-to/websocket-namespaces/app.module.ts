import { Module } from "@nestjs/common";
import { NewsGateway } from "./news.gateway";
import { ScoresGateway } from "./scores.gateway";

@Module({ providers: [NewsGateway, ScoresGateway] })
export class AppModule {}
