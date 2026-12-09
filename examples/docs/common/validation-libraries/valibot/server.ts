import { BunHttpAdapter, validate } from "@bunnery/common";
import * as v from "valibot";

const NewTodo = v.object({
  title: v.pipe(v.string(), v.minLength(1)),
  priority: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(5)),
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
