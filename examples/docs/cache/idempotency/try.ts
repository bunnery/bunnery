const url = "http://localhost:3000/payments";

async function pay(label: string, key: string, amount: number) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "idempotency-key": key,
      "x-user": "ada",
      "content-type": "application/json",
    },
    body: JSON.stringify({ amount }),
  });
  const replayed = response.headers.get("idempotent-replayed") === "true";
  const body = (await response.json()) as { code?: string };
  const shown = body.code ?? JSON.stringify(body);
  console.log(
    `${label}: ${response.status}${replayed ? " replayed" : ""} ${shown}`,
  );
}

await pay("1", "order-41", 1500);
await pay("2", "order-41", 1500); // a retry of 1
await pay("3", "order-41", 9900); // the same key, another amount

// Two at once with a new key: the second arrives while the first runs.
await Promise.all([pay("4", "order-42", 700), pay("5", "order-42", 700)]);
