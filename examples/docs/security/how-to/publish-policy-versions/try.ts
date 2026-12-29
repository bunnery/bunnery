// Gives the server a moment to load a version just
// published: it reads the store every 250 ms.
await Bun.sleep(500);

// A visit from each address, as your proxy reports it.
for (const ip of ["203.0.113.7", "198.51.100.9"]) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": ip },
  });
  const said = response.ok ? (await response.text()).trim() : "";
  console.log(`${ip}: ${response.status} ${said}`.trim());
}
