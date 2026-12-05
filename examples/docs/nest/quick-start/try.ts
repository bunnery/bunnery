const url = "http://localhost:3000/todos";

async function show(response: Response) {
  console.log(response.status, await response.text());
}

await show(await fetch(url));

await show(
  await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Write a server" }),
  }),
);

await show(await fetch(`${url}/2`));
await show(await fetch(`${url}/7`));
await show(await fetch(`${url}/seven`));
