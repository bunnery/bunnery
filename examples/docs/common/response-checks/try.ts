const base = "http://127.0.0.1:3000";

for (const path of ["/users/7", "/users/9", "/broken/7"]) {
  const answer = await fetch(base + path);
  console.log(path, answer.status, await answer.text());
}
