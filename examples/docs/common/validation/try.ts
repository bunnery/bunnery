const url = "http://127.0.0.1:3000/todos";

interface Answer {
  issues?: { path: string; message: string }[];
}

async function show(response: Response) {
  const answer = (await response.json()) as Answer;
  if (!answer.issues) {
    console.log(response.status, JSON.stringify(answer));
    return;
  }
  console.log(response.status, "Validation failed");
  for (const issue of answer.issues) {
    console.log(`  ${issue.path}: ${issue.message}`);
  }
}

function post(body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

await show(await post({ title: "Buy bread" }));
await show(await post({ title: "", priority: 9 }));
await show(await fetch(`${url}?limit=5`));
await show(await fetch(`${url}?limit=many`));
