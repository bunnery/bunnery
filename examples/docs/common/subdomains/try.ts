import { app } from "./server";

async function visit(url: string) {
  const answer = await app.fetch(new Request(url));
  console.log(url.padEnd(31), answer.status, await answer.text());
}

await visit("http://ada.bakery.test/menu");
await visit("http://mill.bakery.test/menu");
await visit("http://nobody.bakery.test/menu");
await visit("http://admin.bakery.test/");
await visit("http://admin.bakery.test/menu");
await visit("http://bakery.test/");
