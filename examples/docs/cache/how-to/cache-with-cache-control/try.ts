async function read(path: string) {
  const response = await fetch(`http://localhost:3000${path}`);
  const state = response.headers.get("x-cache");
  const header = response.headers.get("cache-control") ?? "none";
  console.log(`${path}: ${state}, ${await response.text()}, ${header}`);
}

for (const path of ["/news", "/scores", "/about", "/account"]) {
  await read(path);
  await read(path);
}

await Bun.sleep(1_100); // /scores said one second
await read("/scores");
await read("/news");
