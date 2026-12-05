const url = "http://localhost:3000/prices";

async function show(response: Response) {
  console.log(await response.text());
}

await show(await fetch(`${url}/bread`));
await show(await fetch(`${url}/bread`));
await show(await fetch(`${url}/milk`));

await show(
  await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item: "bread", price: 2.8 }),
  }),
);
await show(await fetch(`${url}/bread`));
