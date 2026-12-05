const attacker = "198.51.100.66";

// The attacker guesses three passwords for bob.
for (const password of ["letmein", "123456", "password"]) {
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    headers: { "X-Forwarded-For": attacker },
    body: JSON.stringify({ username: "bob", password }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`Guess "${password}": ${answer}`);
}

// Then opens the home page, and so does someone else.
for (const visitor of [attacker, "198.51.100.7"]) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": visitor },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${visitor} opens /: ${answer}`);
}
