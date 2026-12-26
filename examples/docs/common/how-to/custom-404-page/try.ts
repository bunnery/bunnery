const base = "http://127.0.0.1:3000";
const heading = /<h1>(.*)<\/h1>/;

for (const path of ["/", "/missing", "/api/orders/7", "/broken"]) {
  const answer = await fetch(base + path);
  const text = await answer.text();
  console.log(path, answer.status, heading.exec(text)?.[1] ?? text);
}
