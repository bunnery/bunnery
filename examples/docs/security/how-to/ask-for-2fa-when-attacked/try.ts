const url = "http://localhost:3000/login";
const deviceCookie = "__Host-bun-security-device";

interface Attempt {
  from: string;
  password: string;
  code?: string;
  cookie?: string;
}

async function signIn(attempt: Attempt) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "X-Forwarded-For": attempt.from,
  });
  const { password, code, cookie } = attempt;
  if (cookie) headers.set("Cookie", cookie);
  const body = JSON.stringify({
    username: "ada",
    password,
    code,
  });
  const response = await fetch(url, {
    method: "POST",
    headers,
    body,
  });
  const text = (await response.text()).trim();
  const status = `${response.status} ${text}`;
  console.log(`${attempt.from}: ${status}`);
  // The device cookie a good sign-in sets.
  return response.headers
    .getSetCookie()
    .find((value) => value.startsWith(deviceCookie))
    ?.split(";")[0];
}

console.log("Ada signs in on her laptop:");
const laptop = "203.0.113.5";
const password = "correct horse";
const cookie = await signIn({ from: laptop, password });

console.log("Someone guesses from five addresses:");
for (let i = 1; i <= 5; i++) {
  const from = `198.51.100.${i}`;
  await signIn({ from, password: `guess-${i}` });
}

console.log("Ada's laptop, which holds its cookie:");
await signIn({ from: laptop, password, cookie });

console.log("Ada on a new phone:");
const phone = "192.0.2.10";
await signIn({ from: phone, password });
await signIn({ from: phone, password, code: "424242" });
