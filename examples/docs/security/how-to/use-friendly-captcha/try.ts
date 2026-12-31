import { z } from "zod";

const url = "http://localhost:3000/contact";

/** A refusal's problem body, and why it was refused. */
const Problem = z.object({ code: z.string() });

function codeOf(text: string) {
  return Problem.parse(JSON.parse(text)).code;
}

for (const token of ["solved", "forged", "down", ""]) {
  const body = new URLSearchParams({
    message: "Hello",
    "frc-captcha-response": token,
  });
  const init = { method: "POST", body };
  const response = await fetch(url, init);
  const text = await response.text();
  const ok = response.status === 200;
  const answer = ok ? text.trim() : codeOf(text);
  const label = token || "no token";
  console.log(`${label}: ${response.status} ${answer}`);
}
