const visitors = [
  ["8.8.8.8", "United States"],
  ["198.51.100.7", "no country"],
];

for (const [address, place] of visitors) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": address },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${address} (${place}): ${answer}`);
}
