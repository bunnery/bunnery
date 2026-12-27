const visitors = [
  ["8.8.8.8", "Google, AS15169"],
  ["1.1.1.1", "Cloudflare, AS13335"],
  ["198.51.100.7", "no network"],
];

for (const [address, network] of visitors) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": address },
  });
  const { status, statusText } = response;
  const answer = `${status} ${statusText}`;
  console.log(`${address} (${network}): ${answer}`);
}
