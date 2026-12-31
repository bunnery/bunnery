// Everyone calls from one office address.
const office = "203.0.113.20";

async function call(user: string, team: string) {
  const response = await fetch("http://localhost:3000/", {
    headers: {
      "X-Forwarded-For": office,
      "X-User": user,
      "X-Team": team,
    },
  });
  await response.body?.cancel();
  console.log(`${user} (${team}): ${response.status}`);
}

for (let i = 0; i < 4; i++) await call("ada", "red");
await call("grace", "red");
await call("grace", "red");
await call("alan", "blue");
