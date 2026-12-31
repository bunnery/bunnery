import { z } from "zod";

const Problem = z.object({ code: z.string() });
const codeOf = (text: string) => Problem.parse(JSON.parse(text)).code;

const sends = [
  ["/contact", "free-1"],
  ["/contact", "bad-token"],
  ["/signup", "free-2"],
  ["/signup", "safe"],
  ["/signup", "risky"],
];

for (const [path, token] of sends) {
  const body = new URLSearchParams({
    message: "Hello",
    "h-captcha-response": token,
  });
  const url = `http://localhost:3000${path}`;
  const response = await fetch(url, { method: "POST", body });
  const text = await response.text();
  const ok = response.status === 200;
  const answer = ok ? text.trim() : codeOf(text);
  console.log(`${path} ${token}: ${response.status} ${answer}`);
}
