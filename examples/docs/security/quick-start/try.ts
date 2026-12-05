for (let attempt = 1; attempt <= 5; attempt++) {
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`Attempt ${attempt}: ${answer}`);
}
