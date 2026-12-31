import { z } from "zod";

const Refusal = z.object({ code: z.string() });

async function logIn(token: string) {
  const headers = { "x-captcha-response": token };
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    headers,
  });
  const text = await response.text();
  if (response.ok) return `200 ${text.trim()}`;
  const { code } = Refusal.parse(JSON.parse(text));
  return `${response.status} ${code}`;
}

for (const token of ["person", "bot", "other", "expired"]) {
  console.log(`${token}: ${await logIn(token)}`);
}
