import { Global, Module } from "@nestjs/common";
import { NotesController } from "./db.controller";
import { DatabaseService, NotesService } from "./db.service";

/**
 * The database, opened while the app starts and closed when it stops, and
 * two routes over its `notes` table. It is global, so any module can inject
 * `DatabaseService`.
 */
@Global()
@Module({
  providers: [
    { provide: DatabaseService, useFactory: () => DatabaseService.open() },
    NotesService,
  ],
  controllers: [NotesController],
  exports: [DatabaseService],
})
export class DatabaseModule {}
