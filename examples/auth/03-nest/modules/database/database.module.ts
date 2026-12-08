/** The database module: the pool, for whatever imports it. */
import { Module } from "@nestjs/common";
import { DatabaseService } from "./database.service";

@Module({ providers: [DatabaseService], exports: [DatabaseService] })
export class DatabaseModule {}
