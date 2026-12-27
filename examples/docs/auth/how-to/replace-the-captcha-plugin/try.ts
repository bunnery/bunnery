import { z } from "zod";

const url = "http://localhost:3000/api/auth/sign-in/email";
const password = "correct horse battery staple";

// The client, unchanged: it sends a fresh Turnstile
// token in x-captcha-response, as it did for the plugin.
async function signIn(pass: string, token: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) headers["x-captcha-response"] = token;
  const body = { email: "ada@example.com", password: pass };
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const Answer = z.object({ code: z.string().optional() });
  const { code } = Answer.parse(await response.json());
  return `${response.status}${code ? ` ${code}` : ""}`;
}

const token = () => `test-${crypto.randomUUID()}`;

await fetch(url.replace("sign-in", "sign-up"), {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    name: "Ada",
    email: "ada@example.com",
    password,
  }),
});

console.log(`No token: ${await signIn(password, "")}`);
console.log(`Wrong: ${await signIn("123456", token())}`);
console.log(`Wrong: ${await signIn("letmein", token())}`);
console.log(`No token now: ${await signIn(password, "")}`);
console.log(`A made-up token: ${await signIn(password, "abc")}`);
console.log(`With a token: ${await signIn(password, token())}`);
