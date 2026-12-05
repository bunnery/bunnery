const calls = [
  ["203.0.113.5", "sk_live_abc"],
  ["203.0.113.5", "sk_live_abc"],
  ["198.51.100.7", "sk_live_abc"],
  ["198.51.100.7", "sk_live_abc"],
  ["198.51.100.7", "sk_live_xyz"],
  ["198.51.100.7", "no key"],
];

for (const [address, key] of calls) {
  const response = await fetch("http://localhost:3000/", {
    headers: {
      "X-Forwarded-For": address,
      Authorization: `Bearer ${key}`,
    },
  });
  const wait = response.headers.has("retry-after");
  const after = wait ? ", with Retry-After" : "";
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${address}, ${key}: ${answer}${after}`);
}
