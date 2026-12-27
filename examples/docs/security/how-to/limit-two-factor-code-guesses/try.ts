interface Guess {
  user: string;
  code: string;
  ip: string;
}

// Sends `user`'s `code` from the address `ip`.
async function send({ user, code, ip }: Guess) {
  const url = "http://localhost:3000/2fa";
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": ip,
    },
    body: JSON.stringify({ user, code }),
  });
  await response.body?.cancel();
  return response.status;
}

// 1. Six guesses at one account, from one address.
const one = { user: "ada", ip: "198.51.100.1" };
const guesses = [];
for (const code of ["000000", "111111", "222222"]) {
  guesses.push(await send({ ...one, code }));
}
for (const code of ["333333", "444444", "555555"]) {
  guesses.push(await send({ ...one, code }));
}
console.log(`One account: ${guesses.join(" ")}`);

// 2. Three guesses at each of four accounts.
const ip = "203.0.113.66";
const spread = [];
for (const user of ["bob", "cy", "dee", "eve"]) {
  for (const code of ["000000", "111111", "222222"]) {
    spread.push(await send({ user, code, ip }));
  }
}
console.log(`Four accounts: ${spread.join(" ")}`);

// 3. The right codes still work, from elsewhere.
const code = "424242";
const ada = { user: "ada", code, ip: "198.51.100.2" };
const bob = { user: "bob", code, ip: "198.51.100.3" };
console.log(`ada: ${await send(ada)}`);
console.log(`bob: ${await send(bob)}`);
