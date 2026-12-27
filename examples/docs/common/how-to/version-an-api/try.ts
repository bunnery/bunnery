import { app } from "./server";

const client = { headers: { "user-agent": "shop-app/1.4" } };

async function show(path: string) {
  const answer = await app.fetch(path, client);
  const sunset = answer.headers.get("sunset");
  const note = sunset ? ` (sunset ${sunset})` : "";
  console.log(`${path}: ${answer.status}${note}`);
  console.log(`  ${await answer.text()}`);
}

await show("/v1/books");
await show("/v1/books/2");
await show("/v2/books");
await show("/v2/books?page=2");
await show("/v2/books/2");
