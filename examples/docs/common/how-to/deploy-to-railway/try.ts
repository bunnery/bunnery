const answer = await fetch("http://127.0.0.1:3000/", {
  headers: { "X-Forwarded-For": "203.0.113.7, 10.0.0.2" },
});
console.log(answer.status, await answer.text());
