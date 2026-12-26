const base = "http://localhost:3000";

async function get(path: string, headers: Record<string, string>) {
  const response = await fetch(`${base}${path}`, { headers });
  const cache = response.headers.get("x-cache");
  return `${cache}: ${await response.text()}`;
}

console.log("By language");
for (const language of ["fr", "de", "fr", "en-GB"]) {
  const answer = await get("/welcome", {
    "accept-language": language,
  });
  console.log(`  ${language}: ${answer}`);
}
const tracked = await get("/welcome", {
  "accept-language": "fr",
  cookie: "_ga=GA1.2.123; consent=yes",
});
console.log(`  fr, with analytics cookies: ${tracked}`);

console.log("By session");
for (const cookie of [
  "session=ada",
  "session=grace",
  "session=ada; _ga=GA1.2.456",
]) {
  console.log(`  ${cookie}: ${await get("/account", { cookie })}`);
}
