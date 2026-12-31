import { z } from "zod";

const url = "http://localhost:3000/signup";
const Refusal = z.object({ message: z.string() });
const why = (text: string) => Refusal.parse(JSON.parse(text)).message;
const email = "ada@mail.org";

async function signUp(password: string) {
  const response = await fetch(url, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const text = await response.text();
  const { ok, status } = response;
  const answer = (ok ? text : why(text)).trim();
  console.log(`${password}: ${status} ${answer}`);
}

await signUp("Password123!");
await signUp("correct horse battery staple");
