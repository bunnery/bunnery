import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const secureFetch = encryptedFetch(encryptor);

// The server to call: 3000 during the rollout.
const server = `http://localhost:${Bun.argv[2] ?? 3000}`;

const post = (body: object) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

for (const route of ["notes", "payments"]) {
  const url = `${server}/api/${route}`;
  // A page loaded before the deploy sends plain text.
  const old = await fetch(url, post({ text: "hi" }));
  // A page loaded after it encrypts.
  const now = await secureFetch(url, post({ text: "hi" }));
  const statuses = `old ${old.status}, new ${now.status}`;
  console.log(`${route}: ${statuses}`);
}

const arrived = await fetch(`${server}/arrived`);
console.log(await arrived.json());
