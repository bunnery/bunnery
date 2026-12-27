import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { expect, test } from "bun:test";
import { createApp } from "./app";

// A key pair for this test run only.
const pair = generateEncryptionKeys();
const keys = pair.privateKey;
const decryptor = createDecryptor({ keys });
const app = createApp(decryptor);
const publicKeys = pair.publicKey;
const encryptor = createEncryptor({ publicKeys });

// Sends to the app with no port, and keeps a copy of
// each request, as a proxy on the way could.
function pageWithProxy() {
  const copies: Request[] = [];
  const secureFetch = encryptedFetch(encryptor, {
    fetch: async (request) => {
      const { url, method, headers } = request;
      const body = await request.arrayBuffer();
      const init = { method, headers, body };
      copies.push(new Request(url, init));
      return app.fetch(new Request(url, init));
    },
  });
  return { secureFetch, copies };
}

const number = "4242 4242 4242 4242";
const card = JSON.stringify({ card: number });
const json = { "content-type": "application/json" };
const post = { method: "POST", headers: json, body: card };
const url = "http://localhost/api/cards";

interface Refusal {
  code: string;
}

test("saves an encrypted card", async () => {
  const { secureFetch, copies } = pageWithProxy();
  const response = await secureFetch(url, post);
  expect(response.status).toBe(201);
  expect(response.encrypted).toBe(true);
  expect(await response.json()).toEqual({ last4: "4242" });

  // The proxy saw no card number.
  const [copy] = copies;
  expect(await copy.text()).not.toContain("4242");
});

test("refuses a copy sent again", async () => {
  const { secureFetch, copies } = pageWithProxy();
  await secureFetch(url, post);
  const response = await app.fetch(copies[0]);
  expect(response.status).toBe(409);
});

test("refuses a card sent in plain text", async () => {
  const response = await app.fetch(new Request(url, post));
  expect(response.status).toBe(415);
  const answer = (await response.json()) as Refusal;
  expect(answer.code).toBe("ENCRYPTION_REQUIRED");
});
