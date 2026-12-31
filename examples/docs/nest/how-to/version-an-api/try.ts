const base = "http://localhost:3000";
const paths = ["/v1/users", "/v2/users", "/v3/users", "/users/count"];

for (const path of paths) {
  const answer = await fetch(base + path);
  console.log(path, answer.status, await answer.text());
}
