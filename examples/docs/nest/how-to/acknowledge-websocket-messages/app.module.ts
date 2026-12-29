import { Module } from "@nestjs/common";
import { NotesGateway } from "./notes.gateway";

@Module({ providers: [NotesGateway] })
export class AppModule {}
