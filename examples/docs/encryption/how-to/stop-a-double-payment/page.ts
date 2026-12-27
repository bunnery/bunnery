import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const secureFetch = encryptedFetch(encryptor);
const url = "http://localhost:3000/api/payments";

// The page makes the id once, when the person presses Pay,
// and sends the same one with every attempt.
const paymentId = crypto.randomUUID();

async function pay(label: string, key = "") {
  const response = await secureFetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // As someone on the way might set it.
      "idempotency-key": key,
    },
    body: JSON.stringify({ paymentId, amount: 1500 }),
  });
  const { headers, status } = response;
  const replayed = headers.get("idempotent-replayed");
  const note = replayed === "true" ? ", replayed" : "";
  const text = await response.text();
  console.log(`${label}: ${status}${note}`, text);
}

await pay("First");
await pay("Retry");
await pay("Changed header", "another-key");
