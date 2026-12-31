import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const Note = z.object({
  id: z.string(),
  title: z.string(),
  done: z.boolean(),
});
const Problem = z.object({ error: z.string() });
const Id = z.object({ id: z.string() });
const Change = z.object({ done: z.boolean() });

const notes = new Map([
  ["1", { id: "1", title: "Buy bread", done: false }],
  ["2", { id: "2", title: "Call the bank", done: false }],
]);
// Note 2 cannot change: its PATCH fails, to show the
// rollback.
const locked = new Set(["2"]);

const listNotes = validate({}, { responses: { 200: z.array(Note) } });
const changeNote = validate(
  { params: Id, body: Change },
  { responses: { 200: Note, 404: Problem, 409: Problem } },
);

export const app = new BunHttpAdapter();

app
  .get("/notes", listNotes, (_req, res) => {
    res.json([...notes.values()]);
  })
  .describe({ cache: { tags: ["notes"] } });

app
  .patch("/notes/:id", changeNote, (req, res) => {
    const note = notes.get(req.params.id);
    if (!note) {
      res.status(404).json({ error: "No such note" });
      return;
    }
    if (locked.has(note.id)) {
      res.status(409).json({ error: "This note is locked" });
      return;
    }
    note.done = req.body.done;
    res.json(note);
  })
  .describe({ cache: { invalidates: ["notes"] } });
