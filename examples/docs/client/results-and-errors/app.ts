import { BunHttpAdapter, validate } from "@kingsleyweb/bun-common";
import { z } from "zod";

const Todo = z.object({ id: z.number(), title: z.string() });
const NotFound = z.object({ error: z.string() });
const Busy = z.object({ error: z.string() });

export const app = new BunHttpAdapter();

app.get(
  "/todos/:id",
  validate(
    { params: z.object({ id: z.coerce.number() }) },
    { responses: { 200: Todo, 404: NotFound } },
  ),
  (req, res) => {
    if (req.params.id !== 1) {
      res.status(404).json({ error: "No such to-do" });
      return;
    }
    res.json({ id: 1, title: "Buy bread" });
  },
);

// Busy for the first two calls, then fine.
let calls = 0;
app.get(
  "/report",
  validate({}, { responses: { 200: Todo, 503: Busy } }),
  (req, res) => {
    calls += 1;
    if (calls <= 2) {
      res.status(503).json({ error: `Busy, call ${calls}` });
      return;
    }
    res.json({ id: 7, title: `Ready on call ${calls}` });
  },
);

// Takes two seconds to answer.
app.get(
  "/slow",
  validate({}, { responses: { 200: Todo } }),
  async (req, res) => {
    await Bun.sleep(2000);
    res.json({ id: 8, title: "Finally" });
  },
);
