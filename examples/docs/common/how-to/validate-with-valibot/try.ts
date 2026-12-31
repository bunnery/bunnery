import { app } from "./server";

const json = { "Content-Type": "application/json" };
async function add(todo: object) {
  const body = JSON.stringify(todo);
  const init = { method: "POST", headers: json, body };
  const answer = await app.fetch("/todos", init);
  console.log(answer.status, await answer.text());
}
async function list(query: string) {
  const answer = await app.fetch(`/todos${query}`);
  console.log(answer.status, await answer.text());
}

await add({ title: "  Buy bread  ", priority: 2 });
await add({ title: "", priority: 9 });
await list("?limit=5");
await list("?limit=lots");
await list("?limit=99");
await list("?done=maybe");
