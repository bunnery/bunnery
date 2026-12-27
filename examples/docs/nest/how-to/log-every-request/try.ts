const base = "http://localhost:3000";

for (const path of ["/books/1", "/books/2", "/nowhere"]) {
  const answer = await fetch(`${base}${path}`);
  console.log(path, answer.status);
}

const stats = await fetch(`${base}/stats`);
console.log("stats", await stats.text());
