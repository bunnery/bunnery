async function call(method: string, path: string, times: number) {
  const statuses: string[] = [];
  let left = "";
  for (let i = 0; i < times; i++) {
    const url = `http://localhost:3000${path}`;
    const answer = await fetch(url, { method });
    statuses.push(String(answer.status));
    left = answer.headers.get("x-ratelimit-remaining") ?? "-";
  }
  console.log(method, path, statuses.join(" "), "left:", left);
}

await call("POST", "/login", 3);
await call("GET", "/prices", 4);
await call("GET", "/health", 5);
