const base = "http://localhost:3000/api/auth";

async function post(path: string, body: object) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return `${response.status} ${response.statusText}`;
}

const password = "correct horse battery staple";
for (const name of ["ada", "bob"]) {
  const email = `${name}@example.com`;
  await post("/sign-up/email", { name, email, password });
}

// Someone guesses Ada's password, four times.
for (let attempt = 1; attempt <= 4; attempt++) {
  const answer = await post("/sign-in/email", {
    email: "ada@example.com",
    password: `guess number ${attempt}`,
  });
  console.log(`Guess ${attempt}: ${answer}`);
}

// Bob signs in from the same computer.
const bob = await post("/sign-in/email", {
  email: "bob@example.com",
  password,
});
console.log(`Bob: ${bob}`);
