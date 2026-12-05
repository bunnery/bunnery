const guesses = ["letmein", "123456", "password", "qwerty"];

for (const [index, password] of guesses.entries()) {
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    body: JSON.stringify({ username: "ada", password }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`Attempt ${index + 1}: ${answer}`);
}
