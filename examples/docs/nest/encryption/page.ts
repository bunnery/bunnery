import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const secureFetch = encryptedFetch(createEncryptor({ publicKeys }));

const url = "http://localhost:3000/answers";
const options = (allergies: string) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ allergies }),
});

const saved = await secureFetch(url, options("peanuts"));
console.log(saved.status, await saved.json());

// Too short for the schema: the 400 is encrypted too.
const refused = await secureFetch(url, options("x"));
console.log(refused.status, "encrypted:", refused.encrypted);

// A request nobody encrypted.
const plain = await fetch(url, options("peanuts"));
const { code } = (await plain.json()) as { code: string };
console.log(plain.status, code);
