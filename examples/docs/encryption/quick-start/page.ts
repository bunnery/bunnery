import { createEncryptor } from "@bunnery/encryption";

// In a real page, write the public key here as text.
const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

const send = async (card: string) => {
  const body = JSON.stringify({ name: "Ada", card });
  console.log("Card readable:", body.includes("4242"));
  const answer = await fetch("http://localhost:3000/profile", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  console.log("Status:", answer.status);
  if (answer.ok) console.log(await answer.json());
};

const number = "4242 4242 4242 4242";

// Encrypted, as the server expects.
await send(await encryptor.encrypt(number, { purpose: "card" }));

// Sent as it is: refused.
await send(number);
