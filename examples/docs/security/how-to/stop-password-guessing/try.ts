// A leaked list of usernames and passwords, tried in turn.
const url = "http://localhost:3000/login";
for (let attempt = 1; attempt <= 12; attempt++) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Forwarded-For": "203.0.113.5" },
    body: JSON.stringify({
      username: `user${attempt}`,
      password: "123456",
    }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`user${attempt}: ${answer}`);
}

// The real owner signs in from another address.
const owner = await fetch(url, {
  method: "POST",
  headers: { "X-Forwarded-For": "198.51.100.7" },
  body: JSON.stringify({
    username: "ada",
    password: "correct horse",
  }),
});
console.log(`ada: ${owner.status} ${owner.statusText}`);
