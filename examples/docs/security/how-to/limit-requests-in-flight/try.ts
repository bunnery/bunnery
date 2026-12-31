const url = "http://localhost:3000/";

// Starts requests 20 ms apart, so they arrive in order,
// and prints each answer once all have finished.
async function together(ips: string[]) {
  const answers = [];
  for (const ip of ips) {
    const headers = { "X-Forwarded-For": ip };
    const answer = fetch(url, { headers });
    answers.push(answer.then((r) => `${ip} ${r.status}`));
    await Bun.sleep(20);
  }
  for (const line of await Promise.all(answers)) {
    console.log(`  ${line}`);
  }
}

console.log("Three at once from one visitor:");
const one = "203.0.113.5";
await together([one, one, one]);

console.log("Four at once from two visitors:");
const two = "198.51.100.7";
await together([one, two, one, two]);
