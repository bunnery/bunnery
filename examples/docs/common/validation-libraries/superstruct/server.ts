import { BunHttpAdapter, toStandardSchema, validate } from "@bunnery/common";
import * as s from "superstruct";

const Todo = s.object({
  title: s.size(s.string(), 1, Infinity),
  priority: s.size(s.integer(), 1, 5),
});

// superstruct has no Standard Schema of its own: wrap it once.
const NewTodo = toStandardSchema<s.Infer<typeof Todo>>(
  (input) => {
    const [error, value] = s.validate(input, Todo);
    if (!error) return { value };
    const issues = error.failures().map((failure) => ({
      message: failure.message,
      path: failure.path,
    }));
    return { issues };
  },
  { vendor: "superstruct" },
);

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
