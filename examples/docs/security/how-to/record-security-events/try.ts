import { createSecurity } from "@bunnery/security";
import {
  analyticsHook,
  createAnalyticsRecorder,
  createEventRing,
  createRedactor,
} from "@bunnery/security/analytics";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

// The parts of an event's request this script prints.
const Text = z.record(z.string(), z.string());
const Sample = z.object({
  method: z.string(),
  path: z.string(),
  query: Text.optional(),
  headers: Text,
});

// A clock the script moves, so the minutes close at once.
let time = Date.UTC(2026, 0, 1, 9, 0, 0);
const now = () => time;

const service = "api";
const recorder = createAnalyticsRecorder({ service, now });
const ring = createEventRing({ service, recorder, now });
const security = createSecurity({
  policy: {
    lists: [
      {
        id: "scanners",
        ip: "203.0.113.0/24",
        action: "block",
      },
    ],
  },
  now,
  // Every decision goes to the counters and the events.
  onDecision: analyticsHook({
    recorder,
    ring,
    redactor: createRedactor(),
  }),
  logger: () => {},
});

const ok = () => new Response("ok");
// The proxy in front of the server is on this machine.
const proxy = { trustProxy: "loopback" } as const;

const server = Bun.serve({
  port: 0,
  fetch: withSecurity(security, ok, proxy),
});

interface Visit {
  ip: string;
  path: string;
  token?: string;
}

async function visit({ ip, path, token }: Visit) {
  const headers = new Headers({ "X-Forwarded-For": ip });
  const bearer = `Bearer ${token}`;
  if (token) headers.set("Authorization", bearer);
  const response = await fetch(new URL(path, server.url), {
    headers,
  });
  await response.body?.cancel();
}

// A minute of traffic: three visitors, and a scanner.
for (const n of [1, 2, 3]) {
  await visit({ ip: `198.51.100.${n}`, path: "/" });
}
const leaky = "/export?token=demo-token-not-a-real-secret";
const token = "demo-bearer-not-a-real-secret";
const ip = "203.0.113.7";
await visit({ ip, path: leaky, token });
await visit({ ip, path: "/.env" });

// 1. The events: one for each refusal.
for (const event of ring.take(100)) {
  const sample = Sample.parse(event.sample);
  const { method, path, query, headers } = sample;
  console.log(event.action, method, path);
  console.log("  query:", JSON.stringify(query ?? {}));
  console.log("  authorization:", headers.authorization);
}

// 2. The counters, once the minute has closed.
time += 60_000;
for (const row of recorder.flush()) {
  if (row.metric !== "requests") continue;
  const dims = JSON.stringify(row.dims);
  console.log(row.metric, dims, row.value);
}

await server.stop();
security.close();
