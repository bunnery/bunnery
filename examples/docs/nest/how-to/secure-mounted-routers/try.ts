const base = "http://localhost:3000/reports";

/** Calls the mounted router as someone, and returns the status. */
async function call(path: string, headers: Record<string, string>) {
  const method = path === "/export" ? "POST" : "GET";
  const answer = await fetch(`${base}${path}`, { method, headers });
  await answer.text();
  return answer.status;
}

console.log("mallory:", await call("/daily", { "x-user-id": "u_mallory" }));

const grace: number[] = [];
for (let i = 0; i < 4; i++) {
  grace.push(await call("/daily", { "x-user-id": "u_grace" }));
}
console.log("grace, four times:", grace.join(", "));

const cookie = "sid=demo-session";
const forged = { cookie, "sec-fetch-site": "cross-site" };
console.log("a cross-site POST:", await call("/export", forged));
const own = { cookie, "sec-fetch-site": "same-origin" };
console.log("a same-origin POST:", await call("/export", own));
