// Calls one route ten times and counts the answers.
async function hammer(method: string, path: string) {
  const counts = { ok: 0, refused: 0 };
  for (let i = 0; i < 10; i++) {
    const url = `http://localhost:3000${path}`;
    const response = await fetch(url, { method });
    await response.body?.cancel();
    if (response.status === 429) counts.refused++;
    else counts.ok++;
  }
  const { ok, refused } = counts;
  const result = `${ok} OK, ${refused} refused`;
  console.log(`${method} ${path}: ${result}`);
}

await hammer("POST", "/login");
await hammer("GET", "/search");
await hammer("GET", "/api/orders");
await hammer("GET", "/");
