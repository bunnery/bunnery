const base = "http://localhost:3000";

// Requests from one address; their statuses, counted.
async function visit(address: string, paths: string[]) {
  const counts = new Map<number, number>();
  const headers = { "X-Forwarded-For": address };
  for (const path of paths) {
    const response = await fetch(base + path, { headers });
    await response.body?.cancel();
    const seen = counts.get(response.status) ?? 0;
    counts.set(response.status, seen + 1);
  }
  for (const [status, count] of counts) {
    console.log(`  ${status}: ${count}`);
  }
}

console.log("A visitor loads the home page 7 times:");
const home = Array.from({ length: 7 }, () => "/");
await visit("203.0.113.5", home);

console.log("A scanner tries 125 missing pages:");
const probes: string[] = [];
for (let i = 1; i <= 125; i++) probes.push(`/p${i}`);
await visit("198.51.100.9", probes);
