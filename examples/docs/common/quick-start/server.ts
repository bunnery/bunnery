import { BunHttpAdapter } from "@kingsleyweb/bun-common";

const app = new BunHttpAdapter();
const todos = ["Buy bread"];

app.get("/todos", (req, res) => {
  res.json(todos);
});

app.post("/todos", (req, res) => {
  const { title } = (req.body ?? {}) as { title?: string };
  if (!title) {
    res.status(400).json({ error: "title is required" });
    return;
  }
  todos.push(title);
  res.status(201).json(todos);
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
