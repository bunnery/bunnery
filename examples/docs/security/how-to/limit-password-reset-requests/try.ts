// Asks for a reset link for `email`, from `ip`.
async function reset(email: string, ip: string) {
  const url = "http://localhost:3000/reset";
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": ip,
    },
    body: JSON.stringify({ email }),
  });
  await response.body?.cancel();
  return response.status;
}

// 1. One inbox, from four addresses.
const one = [];
for (const n of [1, 2, 3, 4]) {
  const ip = `198.51.100.${n}`;
  one.push(await reset("ada@example.com", ip));
}
console.log(`One inbox: ${one.join(" ")}`);

// 2. One address, six inboxes.
const many = [];
for (const n of [1, 2, 3, 4, 5, 6]) {
  const email = `user${n}@example.com`;
  many.push(await reset(email, "203.0.113.50"));
}
console.log(`One address: ${many.join(" ")}`);
