const calls = [
  "sk_free_abc",
  "sk_free_abc",
  "sk_free_abc",
  "sk_pro_xyz",
  "sk_pro_xyz",
  "sk_pro_xyz",
];

for (const key of calls) {
  const response = await fetch("http://localhost:3000/data", {
    headers: { "X-Api-Key": key },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${key}: ${answer}`);
}
