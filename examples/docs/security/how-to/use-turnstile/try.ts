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
  const answer = ok ? text.trim() : JSON.parse(text).code;
  const name = token || "(none)";
  console.log(`${name}: ${response.status} ${answer}`);
}
