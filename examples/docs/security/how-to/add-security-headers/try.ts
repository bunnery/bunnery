const response = await fetch("http://localhost:3000/");
await response.body?.cancel();

const skip = new Set(["date", "content-length"]);
const names = [...response.headers.keys()].sort();
for (const name of names) {
  if (skip.has(name)) continue;
  console.log(`${name}: ${response.headers.get(name)}`);
}
