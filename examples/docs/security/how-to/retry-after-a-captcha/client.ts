import { createClient } from "@bunnery/client";
import { solveCaptchaProblem } from "@bunnery/security/challenge/browser";
import { captchaRetry } from "@bunnery/security/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const baseUrl = "http://127.0.0.1:3000";
const comment = { body: { text: "Nice post!" } };

// Without the middleware, the refusal reaches your code.
const plain = createClient<Routes>({ baseUrl, manifest });
const refused = await plain.post("/comments", comment);
if (refused.status === 403)
  console.log("Without captchaRetry:", 403, refused.error.code);

// With it, a refusal is solved and the call sent again.
const retry = captchaRetry({
  solve: (problem) => {
    console.log(`  the server asked: ${problem.code}`);
    return solveCaptchaProblem(problem);
  },
});
const api = createClient<Routes>({
  baseUrl,
  manifest,
  middleware: [retry],
});
console.log("With captchaRetry:");
const saved = await api.post("/comments", comment);
if (saved.ok) console.log(" ", saved.status, saved.data.text);
