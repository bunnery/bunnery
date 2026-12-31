const base = "http://127.0.0.1:3000";

for (const path of ["/prices.csv", "/receipt"]) {
  const answer = await fetch(base + path);
  console.log(path, answer.status);
  console.log(answer.headers.get("Content-Disposition"));
  console.log(answer.headers.get("Content-Type"));
}
