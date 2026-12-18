import type { EncryptedExchange } from "@bunnery/encryption";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// Each exchange in plain text, as the page has it.
async function show({ request, reply }: EncryptedExchange) {
  const { pathname } = new URL(request.url);
  console.log(request.method, pathname);
  console.log("  sent:", await request.text());
  console.log("  got:", reply.status, await reply.text());
}

const shown: Promise<void>[] = [];
const secureFetch = encryptedFetch(encryptor, {
  onExchange: (exchange) => void shown.push(show(exchange)),
});

const url = "http://localhost:3000/api/answers";
const options = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ allergies: "peanuts" }),
};

await secureFetch(url, options);
await Promise.all(shown);

// Plain text, which the server takes outside production.
console.log("Plain request:", (await fetch(url, options)).status);
