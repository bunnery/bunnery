import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

// The real keys your app issues. Yours live in a database.
const adaKey = "demo-key-for-ada-not-a-real-secret";
const keys = new Set([adaKey]);

// The key in a request's Authorization header, or "".
function keyOf(request: Request) {
  const header = request.headers.get("authorization");
  return (header ?? "").replace(/^Bearer /, "");
}

const security = createSecurity({
  policy: {
    deception: {
      // A key no one was ever given, written only into
      // last quarter's database backup.
      canaries: [
        {
          id: "backup-2026-q3",
          apiKey: "canary-key-in-the-q3-backup",
        },
      ],
    },
  },
  // Which key is calling.
  identify: (request) => {
    const apiKey = keyOf(request);
    return apiKey ? { apiKey } : undefined;
  },
  onWarning: (warning) => {
    const { kind, message } = warning;
    console.log(`warning ${kind}: ${message}`);
  },
  logger: () => {},
});

function app(request: Request) {
  if (!keys.has(keyOf(request))) {
    return new Response("Unknown key\n", { status: 401 });
  }
  return new Response("Your orders\n");
}

// The proxy in front of the server is on this machine.
const proxy = { trustProxy: "loopback" } as const;

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, proxy),
});

console.log(`Listening on ${server.url}`);
