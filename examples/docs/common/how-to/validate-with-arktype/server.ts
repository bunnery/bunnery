import { BunHttpAdapter, validate } from "@bunnery/common";
import { type } from "arktype";

// Each rule with a message of its own, which never repeats
// the value that was sent.
const say = (message: string) => ({ message });

// A query string is text: parse it into a number, then
// check the number.
const Whole = type("string.integer.parse").configure(
  say("Send the limit as a whole number"),
);
const inRange = say("The limit is 1 to 50");
const Range = type("1 <= number <= 50").configure(inRange);
const yesOrNo = say('Send "yes" or "no"');
const YesOrNo = type("'yes' | 'no'").configure(yesOrNo);
const ListQuery = type({
  limit: Whole.to(Range).default("10"),
  "done?": YesOrNo,
});

const Title = type("0 < string <= 80").configure(
  say("Give the to-do a title of up to 80 characters"),
);
const Priority = type("1 <= number.integer <= 5").configure(
  say("Priority is 1 to 5"),
);
const NewTodo = type({
  title: type("string.trim").to(Title),
  priority: Priority,
});
export type TodoInput = typeof NewTodo.infer;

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
