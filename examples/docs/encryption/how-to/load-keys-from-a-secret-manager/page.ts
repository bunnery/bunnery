import { createEncryptor } from "@bunnery/encryption";

const store = "http://localhost:4000";
const keyUrl = `${store}/public-key`;
const url = "http://localhost:3000/notes";

const send = async () => {
  // A real page has its public key built in.
  const publicKeys = await (await fetch(keyUrl)).text();
  const encryptor = createEncryptor({ publicKeys });
  const note = await encryptor.encrypt("hello", {
    purpose: "note",
  });
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ note }),
  });
  console.log(response.status, await response.json());
};

await send();

// The secret manager gets a new key, and the page uses it.
const post = { method: "POST" };
const rotate = await fetch(`${store}/rotate`, post);
console.log(await rotate.text());
await send();

console.log("Waiting 10 seconds");
await Bun.sleep(10_000);
await send();

const reads = await (await fetch(`${store}/reads`)).text();
console.log("Store reads:", reads);
