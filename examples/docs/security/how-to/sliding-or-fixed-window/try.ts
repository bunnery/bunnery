import { createSecurity } from "@bunnery/security";
import type { LimitAlgorithm } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

// A clock the script moves by hand, starting on a minute.
let time = Date.UTC(2026, 0, 1, 12, 0, 0);
const at = (seconds: number) => {
  time = Date.UTC(2026, 0, 1, 12, 0, seconds);
};

// One server for each way of counting: 10 a minute.
function start(algorithm: LimitAlgorithm) {
  const security = createSecurity({
    policy: {
      limits: [
        {
          id: "api",
          limit: 10,
          window: "1m",
          algorithm,
        },
      ],
    },
    now: () => time,
  });
  const ok = () => new Response("ok");
  const fetch = withSecurity(security, ok, {
    trustProxy: "loopback",
  });
  return Bun.serve({ port: 0, fetch });
}

// Sends `count` requests; how many passed.
async function burst(url: URL, count: number) {
  const headers = { "X-Forwarded-For": "203.0.113.5" };
  let passed = 0;
  for (let i = 0; i < count; i++) {
    const response = await fetch(url, { headers });
    await response.body?.cancel();
    if (response.ok) passed++;
  }
  return passed;
}

// Two bursts of ten: at 0:50, and 15 seconds later.
async function compare(algorithm: LimitAlgorithm) {
  const server = start(algorithm);
  at(50);
  const before = await burst(server.url, 10);
  at(65);
  const after = await burst(server.url, 10);
  const counts = `${before} at 0:50, ${after} at 1:05`;
  console.log(`${algorithm}: ${counts}`);
  await server.stop();
}

await compare("fixed-window");
await compare("sliding-window");
await compare("gcra");
