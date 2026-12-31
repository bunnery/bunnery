const first = "http://localhost:3000/prices/apple";
const second = "http://localhost:3001/prices/apple";

for (const url of [first, second]) {
  const answer = await fetch(url);
  const cache = answer.headers.get("x-cache");
  console.log(url, cache, await answer.text());
  await Bun.sleep(50); // the cache stores just after this
}
