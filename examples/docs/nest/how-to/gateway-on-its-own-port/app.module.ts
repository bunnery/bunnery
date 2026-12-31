import { Module } from "@nestjs/common";
import { AdminGateway } from "./admin.gateway";
import { ChatGateway } from "./chat.gateway";

@Module({ providers: [ChatGateway, AdminGateway] })
export class AppModule {}
