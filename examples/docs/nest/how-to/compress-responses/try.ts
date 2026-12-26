async function get(path: string, accept: string) {
  const answer = await fetch(`http://localhost:3000${path}`, {
    headers: { "Accept-Encoding": accept },
    decompress: false,
  });
  const bytes = (await answer.bytes()).length;
  const encoding = answer.headers.get("content-encoding");
  console.log(path, accept, "->", encoding ?? "none", bytes);
}

await get("/products", "identity");
await get("/products", "gzip");
await get("/products", "br, gzip");
await get("/health", "br, gzip");
