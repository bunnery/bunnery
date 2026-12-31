const url = "http://localhost:3000/signup";

type Fields = Record<string, string>;

async function post(from: string, fields: Fields) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Forwarded-For": from },
    body: new URLSearchParams(fields),
  });
  return `${response.status} ${(await response.text()).trim()}`;
}

async function visit(from: string) {
  const response = await fetch(url, {
    headers: { "X-Forwarded-For": from },
  });
  await response.body?.cancel();
  return `${response.status} ${response.statusText}`;
}

// A person leaves the hidden field empty.
const person = { email: "ada@example.com", website: "" };
console.log(`person: ${await post("198.51.100.4", person)}`);

// A bot fills in every field it finds.
const bot = { email: "x@example.com", website: "http://spam" };
console.log(`bot: ${await post("203.0.113.9", bot)}`);
console.log(`bot, next visit: ${await visit("203.0.113.9")}`);
