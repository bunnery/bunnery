import { z } from "zod";

const url = "http://localhost:3000/signup";
const Problem = z.object({ code: z.string() });

async function signUp(email: string, from: string) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Forwarded-For": from },
    body: JSON.stringify({ email }),
  });
  const text = await response.text();
  const { ok, status } = response;
  const answer = ok ? text.trim() : Problem.parse(JSON.parse(text)).code;
  console.log(`${email}: ${status} ${answer}`);
}

const person = "203.0.113.5";
await signUp("ada@mail.org", person);
await signUp("grace@example.com", person);

const bot = "198.51.100.9";
await signUp("x1@mailinator.com", bot);
await signUp("x2@a.burner.io", bot);
await signUp("boss@my-company.com", bot);
await signUp("alan@mail.org", bot);
