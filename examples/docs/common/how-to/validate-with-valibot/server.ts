import { BunHttpAdapter, validate } from "@bunnery/common";
import * as v from "valibot";

// A query string is text: turn it into the number you want.
const Limit = v.pipe(
  v.string(),
  v.digits("Send the limit as a whole number"),
  v.transform(Number),
  v.minValue(1, "The limit is 1 to 50"),
  v.maxValue(50, "The limit is 1 to 50"),
);
const YesOrNo = 'Send "yes" or "no"';
const ListQuery = v.object({
  limit: v.optional(Limit, "10"),
  done: v.optional(v.picklist(["yes", "no"], YesOrNo)),
});

// Your own messages, beside each rule.
const NewTodo = v.object({
  title: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1, "Give the to-do a title"),
    v.maxLength(80, "Keep the title under 80 characters"),
  ),
  priority: v.pipe(
    v.number(),
    v.integer(),
    v.minValue(1, "Priority is 1 to 5"),
    v.maxValue(5, "Priority is 1 to 5"),
  ),
});
export type TodoInput = v.InferOutput<typeof NewTodo>;

interface Todo extends TodoInput {
  id: number;
  done: boolean;
}
const todos: Todo[] = [];
const respond = { onFailure: "respond" } as const;
const checkQuery = validate({ query: ListQuery }, respond);
const checkBody = validate({ body: NewTodo }, respond);

export const app = new BunHttpAdapter();

app.get("/todos", checkQuery, (req, res) => {
  // req.query is { limit: number; done?: "yes" | "no" }
  const { limit, done } = req.query;
  const isDone = done === "yes";
  const wanted = todos.filter(
    (todo) => done === undefined || todo.done === isDone,
  );
  res.json(wanted.slice(0, limit));
});

app.post("/todos", checkBody, (req, res) => {
  // req.body is { title: string; priority: number }
  const id = todos.length + 1;
  const todo = { id, done: false, ...req.body };
  todos.push(todo);
  res.status(201).json(todo);
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
