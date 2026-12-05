const url = "http://localhost:3000/signups";

async function signUp(body: object) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  console.log(response.status, await response.text());
}

await signUp({ email: "ada@example.com", age: "36" });
await signUp({ email: "ada", age: 9 });
