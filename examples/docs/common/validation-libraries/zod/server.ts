import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const NewTodo = z.object({
  title: z.string().min(1),
  priority: z.number().int().min(1).max(5),
});

const app = new BunHttpAdapter();
const respond = { onFailure: "respond" } as const;

app.post("/todos", validate({ body: NewTodo }, respond), (req, res) => {
  // req.body is { title: string; priority: number }
  res.status(201).json(req.body);
});

const tries = [{ title: "Buy bread", priority: 2 }, { title: "" }];
for (const body of tries) {
  const response = await app.fetch("/todos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  console.log(response.status, await response.text());
}
