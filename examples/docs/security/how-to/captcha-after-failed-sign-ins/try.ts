import { solvePowChallenge } from "@bunnery/security/challenge";
import type { PowChallengeData } from "@bunnery/security/challenge";

// What a refusal holds: the widgets that would do.
interface Refusal {
  code: string;
  captcha: { providers: { data: PowChallengeData }[] };
}

const url = "http://localhost:3000/login";
const headers = {
  "Content-Type": "application/json",
  "X-Forwarded-For": "203.0.113.5",
};

async function signIn(password: string, captchaToken?: string) {
  const body = { username: "ada", password, captchaToken };
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return response;
}

// Two wrong passwords, then a third try.
for (const password of ["123456", "password", "letmein"]) {
  const response = await signIn(password);
  const text = await response.text();
  const code = response.status === 403 ? JSON.parse(text).code : text;
  console.log(`${password}: ${response.status} ${code}`);
}

// The right password, with the puzzle solved.
const asked = (await (await signIn("")).json()) as Refusal;
const [widget] = asked.captcha.providers;
if (!widget) throw new Error("no widget offered");
const token = solvePowChallenge(widget.data);
const response = await signIn("correct horse", token);
console.log(`correct horse: ${response.status} ${await response.text()}`);
