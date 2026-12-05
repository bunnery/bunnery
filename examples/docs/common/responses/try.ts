const tries = [
  ["GET", "/text"],
  ["GET", "/json"],
  ["POST", "/books"],
  ["GET", "/old"],
  ["GET", "/theme"],
  ["GET", "/notes"],
];

for (const [method, path] of tries) {
  const url = `http://127.0.0.1:3000${path}`;
  const response = await fetch(url, {
    method,
    redirect: "manual",
  });
  console.log(`${method} ${path}: ${response.status}`);
  const names = ["content-type", "location", "set-cookie"];
  for (const name of names) {
    const value = response.headers.get(name);
    if (value) console.log(`  ${name}: ${value}`);
  }
  console.log(`  body: ${await response.text()}`);
}
