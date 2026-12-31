import { z } from "zod";

const url = "http://localhost:3000/comments";

const visits = [
  ["GET", "203.0.113.9", "a cloud server"],
  ["POST", "203.0.113.9", "a cloud server"],
  ["POST", "198.51.100.7", "a home connection"],
];

/** A refusal's problem body, and why it was refused. */
const Problem = z.object({ code: z.string() });

function codeOf(text: string) {
  return Problem.parse(JSON.parse(text)).code;
}

for (const [method, address, who] of visits) {
  const response = await fetch(url, {
    method,
    headers: { "X-Forwarded-For": address },
  });
  const text = await response.text();
  const ok = response.status === 200;
  const says = ok ? text.trim() : codeOf(text);
  const { status } = response;
  console.log(`${method} from ${who}: ${status} ${says}`);
}
