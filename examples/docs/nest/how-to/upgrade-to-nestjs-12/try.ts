const base = "http://localhost:3000";
const page = /<pre>(.*)<\/pre>/;

for (const path of ["/api/hello", "/api/nope", "/nope"]) {
  const answer = await fetch(base + path);
  const type = answer.headers.get("content-type");
  const text = await answer.text();
  const html = page.exec(text)?.[1];
  const shown = html ? `<pre>${html}</pre>` : text;
  console.log(path, answer.status, type);
  console.log(" ", shown);
}
