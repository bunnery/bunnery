const url = "http://127.0.0.1:3000/login";

for (let attempt = 1; attempt <= 5; attempt++) {
  const response = await fetch(url, { method: "POST" });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`Attempt ${attempt}: ${answer}`);
}
