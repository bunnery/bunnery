import { BunHttpAdapter, validate } from "@kingsleyweb/bun-common";
import { z } from "zod";

const NewTodo = z.object({
  title: z.string().min(1),
  priority: z.number().int().min(1).max(5).default(3),
});

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).default(10),
});

const app = new BunHttpAdapter();

app.post(
  "/todos",
  validate({ body: NewTodo }, { onFailure: "respond" }),
  (req, res) => {
    const { title, priority } = req.body;
    res.status(201).json({ title, priority });
  },
);

app.get(
  "/todos",
  validate({ query: ListQuery }, { onFailure: "respond" }),
  (req, res) => {
    res.json({ limit: req.query.limit });
  },
);

await app.listen(3000);
console.log(`Listening on ${app.url}`);
