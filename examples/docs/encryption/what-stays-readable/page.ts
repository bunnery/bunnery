import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const secureFetch = encryptedFetch(encryptor);

// Through the proxy, with a query and a cookie.
const url = "http://localhost:4000/api/cards?ref=summer";
const response = await secureFetch(url, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    cookie: "session=ada",
  },
  body: JSON.stringify({ card: "4242 4242 4242 4242" }),
});
console.log("Answer:", await response.json());
