// The server reloads the file a moment after you save it.
await Bun.sleep(500);

for (const from of ["203.0.113.9", "198.51.100.66"]) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": from },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${from}: ${answer}`);
}
