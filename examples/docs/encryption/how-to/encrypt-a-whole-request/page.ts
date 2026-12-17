import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// What someone between the page and the server can copy.
let copy = new ArrayBuffer();

const secureFetch = encryptedFetch(encryptor, {
  fetch: async (request) => {
    copy = await request.clone().arrayBuffer();
    return fetch(request);
  },
});

const url = "http://localhost:3000/api/answers";
const options = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ allergies: "peanuts" }),
};

const response = await secureFetch(url, options);
console.log(response.status, await response.json());

const seen = new TextDecoder().decode(copy);
console.log("Copy shows peanuts:", seen.includes("peanuts"));

// The copy is sent again, as it was.
const type = "application/vnd.bunnery.encrypted";
const again = await fetch(url, {
  method: "POST",
  headers: { "content-type": type },
  body: copy,
});
console.log("Copy sent again:", again.status);

// And a request nobody encrypted.
console.log("Plain request:", (await fetch(url, options)).status);
