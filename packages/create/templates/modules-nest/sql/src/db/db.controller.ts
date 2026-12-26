import type { NewNote, Note, Notes } from "./db.dto";
import { Controller, Get, Inject, Post } from "@nestjs/common";
import { Validate, ValidBody } from "@bunnery/nest";
import { InvalidDto } from "../app.dto";
import { NewNoteDto, NoteDto, NotesDto } from "./db.dto";
import { NotesService } from "./db.service";

/** `GET /notes` and `POST /notes`, over the database's `notes` table. */
@Controller("notes")
export class NotesController {
  constructor(@Inject(NotesService) private readonly notes: NotesService) {}

  /** The newest notes first. */
  @Get()
  @Validate({ responses: { 200: NotesDto } })
  async list(): Promise<Notes> {
    return { notes: await this.notes.latest() };
  }

  /** Stores a note, its text trimmed. */
  @Post()
  @Validate({ body: NewNoteDto, responses: { 201: NoteDto, 400: InvalidDto } })
  add(@ValidBody() body: NewNote): Promise<Note> {
    return this.notes.add(body.text);
  }
}
