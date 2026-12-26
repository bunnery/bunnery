const base = "http://localhost:3000/prices";

async function show(label: string, init?: RequestInit) {
  const answer = await fetch(`${base}/apple`, init);
  const cache = answer.headers.get("x-cache");
  const body = await answer.text();
  console.log(label, answer.status, cache, body);
  await Bun.sleep(50); // the cache stores just after this
  return answer.headers.get("etag") ?? "";
}

const etag = await show("first: ");
await show("second:");
const headers = { "If-None-Match": etag };
await show("etag:  ", { headers });

await fetch(`${base}/sale`, { method: "POST" });
await show("sale:  ");
