import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const Note = z.object({ id: z.string(), title: z.string() });
const Problem = z.object({ error: z.string() });
const Id = z.object({ id: z.string() });
const Change = z.object({ title: z.string().min(1) });

const notes = new Map([
  ["1", { id: "1", title: "Buy bread" }],
  ["2", { id: "2", title: "Call the bank" }],
]);

const listNotes = validate({}, { responses: { 200: z.array(Note) } });
const readNote = validate(
  { params: Id },
  { responses: { 200: Note, 404: Problem } },
);
const changeNote = validate(
  { params: Id, body: Change },
  { responses: { 200: Note, 404: Problem } },
);

export const app = new BunHttpAdapter();

app
  .get("/notes", listNotes, (_req, res) => {
    res.json([...notes.values()]);
  })
  .describe({ cache: { tags: ["notes"] } });

app
  .get("/notes/:id", readNote, (req, res) => {
    const note = notes.get(req.params.id);
    if (!note) {
      res.status(404).json({ error: "No such note" });
      return;
    }
    res.setEtag(true);
    res.json(note);
  })
  .describe({ cache: { tags: ["note:{id}", "notes"] } });

app
  .patch("/notes/:id", changeNote, (req, res) => {
    const note = notes.get(req.params.id);
    if (!note) {
      res.status(404).json({ error: "No such note" });
      return;
    }
    note.title = req.body.title;
    res.json(note);
  })
  .describe({
    cache: { invalidates: ["note:{id}", "notes"] },
  });
