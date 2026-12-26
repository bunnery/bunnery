import type { RouterHandler } from "@bunnery/common";
import { BunHttpAdapter, validate } from "@bunnery/common";
import { liveInvalidation } from "@bunnery/common/live";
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
  ["2", { id: "2", title: "Call the bank", done: true }],
]);

const listNotes = validate({}, { responses: { 200: z.array(Note) } });
const changeNote = validate(
  { params: Id, body: Change },
  { responses: { 200: Note, 404: Problem } },
);

// Who may listen. A real app checks the session here:
// answering refuses the connection, next() lets it in.
const signedIn: RouterHandler = (_req, _res, next) => next();

export const app = new BunHttpAdapter();
// First, before the routes: it watches their answers.
app.use(liveInvalidation(app, { authorize: signedIn }));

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
    note.done = req.body.done;
    res.json(note);
  })
  .describe({ cache: { invalidates: ["notes"] } });
