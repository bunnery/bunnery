import { createClient } from "@bunnery/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});

const bytes = new Uint8Array(2048);
const photo = new File([bytes], "cat.png", {
  type: "image/png",
});

const saved = await api.post("/photos", {
  body: { caption: "Our cat" },
  files: { photo },
});
if (saved.ok) {
  const { caption, name, type, size } = saved.data;
  console.log("Saved:", caption, name, type, size);
}

const signup = await api.post("/signups", {
  body: { email: "ada@example.com", plan: "pro" },
});
if (signup.ok) console.log("Signed up:", signup.data.email);
