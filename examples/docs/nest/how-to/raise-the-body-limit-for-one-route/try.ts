const rows = Array.from({ length: 2000 }, (_, i) => `row ${i}`);
const body = JSON.stringify({ rows }); // about 20 KB

for (const path of ["/import", "/notes"]) {
  const answer = await fetch(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  console.log(path, answer.status, await answer.text());
}
