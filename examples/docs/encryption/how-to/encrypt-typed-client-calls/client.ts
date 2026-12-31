import { createClient } from "@bunnery/client";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// What went over the wire, as a proxy on the way saw it.
const seen: string[] = [];
async function wire(request: Request) {
  const { headers, method, url } = request;
  const type = headers.get("content-type") ?? "no body";
  const { pathname } = new URL(url);
  console.log(`Sent ${method} ${pathname}: ${type}`);
  seen.push(await request.clone().text());
  return fetch(request);
}

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
  fetch: wire,
  // Last, so nothing after it changes the plain request.
  middleware: [encryptRoutes(encryptor, { manifest })],
});

const profile = await api.get("/profile");
console.log("Profile:", profile.ok && profile.data.name);

const number = "4242 4242 4242 4242";
const card = { body: { number } };
const saved = await api.post("/cards", card);
console.log("Card:", saved.ok && saved.data.last4);
const shown = seen.some((body) => body.includes("4242"));
console.log("Card number on the wire:", shown);
