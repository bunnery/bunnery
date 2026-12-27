import { z } from "zod";

/** A note, as the routes answer it. */
export const NoteDto = z.object({
  id: z.string(),
  text: z.string(),
  createdAt: z.string(),
});

/** A note, as the routes answer it. */
export type Note = z.infer<typeof NoteDto>;

/** What `GET /notes` answers: the newest notes first. */
export const NotesDto = z.object({ notes: z.array(NoteDto) });

/** What `GET /notes` answers. */
export type Notes = z.infer<typeof NotesDto>;

/** What `POST /notes` takes. */
export const NewNoteDto = z.object({ text: z.string().trim().min(1).max(500) });

/** What `POST /notes` takes. */
export type NewNote = z.infer<typeof NewNoteDto>;

/** A row of `notes`; the engines hand a BIGINT back as a number or a string. */
export const NoteRowDto = z.object({
  id: z.string(),
  body: z.string(),
  created_at: z.coerce.number(),
});

/** A row of `notes`, as {@link NoteRowDto} reads it. */
export type NoteRow = z.infer<typeof NoteRowDto>;

/** The rows of a `SELECT` from `notes`. */
export const NoteRowsDto = z.array(NoteRowDto);
