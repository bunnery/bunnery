import { createSecurity, requestFacts } from "@bunnery/security";

// A clock this script moves by hand.
let time = Date.UTC(2027, 0, 4, 9, 0, 0);
const minute = 60 * 1000;
const hour = 60 * minute;

const security = createSecurity({
  policy: {
    // Your own event, which your code reports. Others
    // weigh 0 unless you give them a weight.
    ladder: { weights: { "form.spam": 4 } },
  },
  now: () => time,
});

const spammer = "203.0.113.5";
const request = new Request("http://localhost/comments");
const facts = requestFacts(request, { peer: spammer });

// What stands against the spammer now, and for how long.
function standing() {
  const ban = security.bans()[0];
  if (ban?.expiresAt == null) return "nothing";
  const left = (ban.expiresAt - time) / minute;
  const hours = `${left / 60} h`;
  const shown = left < 60 ? `${left} min` : hours;
  return `${ban.action} for ${shown}`;
}

async function offend(times: number) {
  for (let i = 1; i <= times; i++) {
    await security.signal(facts, "form.spam");
    console.log(`  offence ${i}: ${standing()}`);
  }
}

// Moves the clock past the spammer's ban.
function waitItOut() {
  const ban = security.bans()[0];
  time = (ban?.expiresAt ?? time) + 1000;
}

console.log("One spam comment, then two quiet hours:");
await offend(1);
time += 2 * hour;
console.log(`  then: ${standing()}`);

for (const round of [1, 2, 3, 4]) {
  console.log(`Round ${round}, three spam comments:`);
  await offend(3);
  waitItOut();
}
