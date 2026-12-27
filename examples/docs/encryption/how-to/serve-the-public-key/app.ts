import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { z } from "zod";

const KeyAnswer = z.object({ publicKeys: z.array(z.string()) });

let server = "http://localhost:3000";

// Called on the first request, and again when the
// server answers that it no longer has the key.
const loadKey = async () => {
  const response = await fetch(`${server}/encryption-keys`);
  const { publicKeys } = KeyAnswer.parse(await response.json());
  console.log(`Loaded key ${publicKeys[0]?.slice(0, 10)}…`);
  return publicKeys;
};

const encryptor = createEncryptor({ publicKeys: loadKey });
const secureFetch = encryptedFetch(encryptor);

const send = async (text: string) => {
  const response = await secureFetch(`${server}/notes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  console.log(`Note ${text}: ${response.status}`);
};

await send("one");
await send("two");

// A deploy replaces the server, and its key.
server = "http://localhost:4000";
await send("three");
