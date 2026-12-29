import { Module } from "@nestjs/common";
import { WorkGateway } from "./work.gateway";

@Module({ providers: [WorkGateway] })
export class AppModule {}
