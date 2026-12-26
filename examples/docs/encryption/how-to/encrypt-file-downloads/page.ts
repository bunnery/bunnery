import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// What someone between the server and the page can copy.
let copy = "";
const secureFetch = encryptedFetch(encryptor, {
  fetch: async (request) => {
    const response = await fetch(request);
    const headers = [...response.headers].join("\n");
    copy = headers + (await response.clone().text());
    return response;
  },
});

const url = "http://localhost:3000/api/reports/42";
const response = await secureFetch(url);
const file = await response.blob();

// The name travels inside the encrypted reply.
const { headers } = response;
const disposition = headers.get("content-disposition") ?? "";
const named = /filename="?([^";]+)/.exec(disposition);
const name = named?.[1] ?? "report.txt";

console.log("Status:", response.status);
console.log("Type:", headers.get("content-type"));
console.log("Name:", name);
console.log("Copy shows the name:", copy.includes("blood"));
console.log("Copy shows the file:", copy.includes("normal"));

// A page links to URL.createObjectURL(file) instead.
await Bun.write(`downloads/${name}`, file);
