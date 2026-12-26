const base = "http://127.0.0.1:3000";

for (const path of ["/health", "/ready"]) {
  const answer = await fetch(base + path);
  const via = answer.headers.get("X-Served-By");
  const body = await answer.text();
  console.log(path, answer.status, body, via);
}
