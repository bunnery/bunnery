import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const secureFetch = encryptedFetch(encryptor);

interface Answer {
  code?: string;
}

// The page calls the proxy, at the addresses it shows.
const proxy = "http://localhost:4000";
const paths = ["/v1/unaware", "/v1/items", "/v1/orders"];

for (const path of paths) {
  const url = `${proxy}${path}?page=2`;
  const response = await secureFetch(url);
  const body = (await response.json()) as Answer;
  const answer = response.ok ? body : body.code;
  console.log(path, response.status, answer);
}
