import { z } from "zod";

const Problem = z.object({ code: z.string() });
const codeOf = (text: string) => Problem.parse(JSON.parse(text)).code;

const tokens = [
  "",
  "bad-token",
  "other-site",
  "other-action",
  "good-token",
  "good-token",
];

for (const token of tokens) {
  const body = new URLSearchParams({
    email: "ada@example.com",
    "cf-turnstile-response": token,
  });
  const response = await fetch("http://localhost:3000/signup", {
    method: "POST",
    body,
  });
  const text = await response.text();
  const ok = response.status === 200;
  const answer = ok ? text.trim() : codeOf(text);
  const name = token || "(none)";
  console.log(`${name}: ${response.status} ${answer}`);
}
