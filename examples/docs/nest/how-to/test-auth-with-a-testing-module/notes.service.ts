import { Injectable } from "@nestjs/common";

/** Where notes are kept. The app's would read a database. */
@Injectable()
export class NotesService {
  async notesOf(owner: string): Promise<string[]> {
    throw new Error(`no database in this example, so no notes for ${owner}`);
  }
}
