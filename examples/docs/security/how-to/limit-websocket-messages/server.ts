import type { Server } from "bun";
import { createSecurity } from "@bunnery/security";
import type { SocketLimiter } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    messages: {
      // Five a second for each socket, with bursts of ten.
      perConnection: { limit: 5, window: "1s" },
    },
  },
  logger: () => {},
});

// What each open socket keeps: its own message limiter.
interface Socket {
  limiter: SocketLimiter;
}

function app(request: Request, server: Server<Socket>) {
  // The facts withSecurity read from the upgrade.
  const facts = requestSecurity(request)?.facts;
  if (facts) {
    const data = { limiter: security.socket(facts) };
    if (server.upgrade(request, { data })) return;
  }
  const text = "Open a WebSocket\n";
  return new Response(text, { status: 426 });
}

// The proxy in front of the server is on this machine.
const proxy = { trustProxy: "loopback" } as const;

const server = Bun.serve<Socket>({
  port: 3000,
  fetch: withSecurity(security, app, proxy),
  websocket: {
    async message(ws, text) {
      const decision = await ws.data.limiter.message();
      if (decision.action === "close") {
        ws.close(decision.code, decision.reason);
      } else if (decision.action === "allow") {
        ws.send(`echo ${String(text)}`);
      }
    },
  },
});

console.log(`Listening on ${server.url}`);
