// Sends one request to my-app as `from`; its status.
async function visit(from: string, path: string, body?: object) {
  const response = await fetch(`http://localhost:3000${path}`, {
    method: body ? "POST" : "GET",
    headers: { "X-Forwarded-For": from },
    body: JSON.stringify(body),
  });
  return response.status;
}

// Counts the answers, such as { "200": 3, "403": 1 }.
function count(statuses: number[]) {
  const counts: Record<string, number> = {};
  for (const status of statuses) {
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return JSON.stringify(counts);
}

// Twenty visitors open the home page twice each.
const visits: number[] = [];
for (let n = 10; n < 30; n++) {
  visits.push(await visit(`198.51.100.${n}`, "/"));
  visits.push(await visit(`198.51.100.${n}`, "/"));
}
console.log(`Visitors: ${count(visits)}`);

// An attacker tries 30 stolen passwords.
const stolen: number[] = [];
for (let n = 0; n < 30; n++) {
  const login = { username: `user${n}`, password: `pw${n}` };
  stolen.push(await visit("198.51.100.66", "/login", login));
}
console.log(`Stolen passwords: ${count(stolen)}`);

// The blocked range knocks ten times.
const blocked: number[] = [];
for (let n = 0; n < 10; n++) {
  blocked.push(await visit("203.0.113.9", "/"));
}
console.log(`Blocked range: ${count(blocked)}`);

// my-app reports its bans every few seconds. Ask the
// control plane until the attacker's ban arrives.
interface Bans {
  items: { subject: { value: string }; rule: string }[];
}
for (let tries = 0; tries < 20; tries++) {
  await Bun.sleep(1000);
  const bans = "http://127.0.0.1:4000/security-api/bans";
  const answer = await fetch(bans, {
    headers: { Cookie: "operator=ada-token" },
  });
  const { items } = (await answer.json()) as Bans;
  if (items.length > 0) {
    for (const ban of items) {
      console.log(`Control plane: ${ban.subject.value} banned`);
    }
    break;
  }
}
