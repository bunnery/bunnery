import { BunHttpAdapter } from "@kingsleyweb/bun-common";

// Builds the app, without starting it.
export function createApp() {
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

  return app;
}
