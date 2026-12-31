// The headers of four browsers: English, Canadian French, German, and
// German with a "lang" cookie that picks French.
const browsers: Record<string, string>[] = [
  { "accept-language": "en-GB" },
  { "accept-language": "fr-CA,fr;q=0.9" },
  { "accept-language": "de" },
  { "accept-language": "de", cookie: "lang=fr" },
];

for (const headers of browsers) {
  const answer = await fetch("http://localhost:3000/basket", { headers });
  const lang = answer.headers.get("content-language");
  console.log(`${JSON.stringify(headers)} → ${lang}: ${await answer.text()}`);
}
