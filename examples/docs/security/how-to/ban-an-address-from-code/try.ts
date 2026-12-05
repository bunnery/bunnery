const comments = [
  ["203.0.113.5", "Buy now at cheap-pills.example"],
  ["203.0.113.5", "Hello again"],
  ["198.51.100.7", "Lovely post"],
];

for (const [address, text] of comments) {
  const url = "http://localhost:3000/comments";
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Forwarded-For": address },
    body: text,
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${address}, "${text}": ${answer}`);
}
