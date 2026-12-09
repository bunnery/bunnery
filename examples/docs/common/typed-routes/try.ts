import { createClient } from "@bunnery/client";
import type { RoutesOf } from "@bunnery/common";
import { app } from "./app";
import type { todos } from "./todos";

const api = createClient<RoutesOf<typeof todos>>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
});

const files = await app.fetch("/files/ada/2026/notes.txt");
console.log(await files.text());
const help = await app.fetch("/help/fr");
console.log(await help.text());

const added = await api.post("/todos/", {
  headers: { "x-user": "ada" },
  body: { title: "Water the plants", due: "2026-12-24" },
});
if (added.ok) console.log(added.status, added.data.title);

const one = await api.get("/todos/:id", { params: { id: 2 } });
if (one.ok) console.log(one.status, one.data.due);

const none = await api.get("/todos/:id", { params: { id: 9 } });
if (!none.ok && none.status === 404) {
  console.log(none.status, none.error.error);
}

// @ts-expect-error: id is a number, so TypeScript refuses "two"
const wrong = await api.get("/todos/:id", { params: { id: "two" } });
console.log(wrong.status);
