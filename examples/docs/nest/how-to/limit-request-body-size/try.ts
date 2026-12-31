const url = "http://localhost:3000/notes";

async function send(text: string) {
  const answer = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  console.log(answer.status, await answer.text());
}

await send("Buy bread"); // a few bytes
await send("x".repeat(20_000)); // about 20 KB
