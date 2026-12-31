import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

// Read the API's document as the docs viewer does: encrypted.
const encryptor = createEncryptor({
  publicKeys: Bun.env.ENCRYPTION_PUBLIC_KEY!,
});
const secureFetch = encryptedFetch(encryptor);
const url = "http://localhost:3000/admin/jobs-api/openapi.json";

type Operation = Record<string, unknown>;
interface Document {
  paths: Record<string, Record<string, Operation>>;
}
const document = (await (await secureFetch(url)).json()) as Document;

const mark = "x-bunnery-encryption";
const queues = document.paths["/queues"].get;
console.log("GET /queues:", JSON.stringify(queues[mark]));
const operations = Object.values(document.paths).flatMap(Object.values);
console.log(
  "Every operation marked:",
  operations.every((operation: Operation) => mark in operation),
);

// And a request nobody encrypted.
console.log("Plain request:", (await fetch(url)).status);
