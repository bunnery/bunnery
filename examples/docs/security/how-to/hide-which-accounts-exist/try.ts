const url = "http://localhost:3000/login";

async function login(username: string, password: string) {
  const started = performance.now();
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const body = await response.text();
  const ms = performance.now() - started;
  const held = ms >= 290 ? "held" : "fast";
  console.log(`${username}: ${response.status} ${held}`);
  console.log(`  ${body}`);
}

await login("ada", "wrong guess");
await login("grace", "wrong guess");
await login("ada", "correct horse");
