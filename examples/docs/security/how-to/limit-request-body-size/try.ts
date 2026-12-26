const kB = (n: number) => new Uint8Array(n * 1000);

const sends: [string, string, Uint8Array][] = [
  ["/avatar", "image/png", kB(50)],
  ["/avatar", "image/png", kB(200)],
  ["/avatar", "application/pdf", kB(50)],
  ["/notes", "text/plain", kB(5)],
  ["/notes", "text/plain", kB(50)],
];

for (const [path, type, body] of sends) {
  const url = `http://localhost:3000${path}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": type },
    body,
  });
  await response.body?.cancel();
  const size = `${body.length / 1000} kB ${type}`;
  const { status, statusText } = response;
  const answer = `${status} ${statusText}`;
  console.log(`${path}, ${size}: ${answer}`);
}
