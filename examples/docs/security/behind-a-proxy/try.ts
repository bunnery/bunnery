const first = "203.0.113.5";
const second = "198.51.100.7";
const visitors = [first, first, first, second];

for (const address of visitors) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": address },
  });
  const answer = response.ok
    ? (await response.text()).trim()
    : `${response.status} ${response.statusText}`;
  console.log(`${address} gets: ${answer}`);
}
