for (let attempt = 1; attempt <= 11; attempt++) {
  const started = performance.now();
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    body: JSON.stringify({
      username: "ada",
      password: `guess-${attempt}`,
    }),
  });
  const slow = performance.now() - started > 900;
  const note = slow ? ", slowed" : "";
  const answer = `${response.status} ${response.statusText}`;
  console.log(`Guess ${attempt}: ${answer}${note}`);
}
