const base = "http://127.0.0.1:3000";
const rows = Array.from({ length: 5000 }, (_, id) => ({
  id,
  name: `Product ${id}`,
}));
const body = JSON.stringify({ rows });
const kb = Math.round(body.length / 1024);
console.log(`Sending ${kb} KB`);

for (const path of ["/notes", "/import"]) {
  const answer = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  console.log(path, answer.status, answer.statusText);
}
