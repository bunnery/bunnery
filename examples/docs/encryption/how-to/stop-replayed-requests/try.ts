import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { z } from "zod";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// Someone on the way keeps a copy of the request.
let copy = new ArrayBuffer(0);
const secureFetch = encryptedFetch(encryptor, {
  fetch: async (request) => {
    copy = await request.clone().arrayBuffer();
    return fetch(request);
  },
});

const one = "http://localhost:3000/api/payments";
const two = "http://localhost:4000/api/payments";

const Receipt = z.object({ payments: z.number() });
const Refusal = z.object({ code: z.string() });

const response = await secureFetch(one, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ amount: 50 }),
});
const receipt = Receipt.parse(await response.json());
console.log("Payment:", response.status, receipt);

// The copy, sent again as it was, to each server.
const type = "application/vnd.bunnery.encrypted";
for (const url of [one, two]) {
  const again = await fetch(url, {
    method: "POST",
    headers: { "content-type": type },
    body: copy,
  });
  const { code } = Refusal.parse(await again.json());
  console.log("Copy:", again.status, code);
}
