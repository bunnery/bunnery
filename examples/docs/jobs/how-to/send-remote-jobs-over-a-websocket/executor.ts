import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { inbox } from "./inbox";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: async (job) => {
      await job.updateProgress(50);
      return `${job.id} resized`;
    },
  },
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Each WebSocket is one session: many jobs, one connection.
const server = Bun.serve<{ inbound: ReturnType<typeof inbox> }>({
  port: 4000,
  fetch(request, srv) {
    const data = { inbound: inbox() };
    if (srv.upgrade(request, { data })) return undefined;
    return new Response("WebSocket only", { status: 426 });
  },
  websocket: {
    open(ws) {
      executor.acceptSession({
        capabilities: { encoding: "text" },
        label: `session from ${ws.remoteAddress}`,
        send: async (frame) => {
          ws.send(decoder.decode(frame));
        },
        frames: ws.data.inbound.frames(),
        close: async (options) => {
          ws.close(4000, options?.reason ?? "");
        },
      });
    },
    message(ws, message) {
      const text = typeof message === "string" ? message : "";
      ws.data.inbound.push(encoder.encode(text));
    },
    close(ws) {
      ws.data.inbound.end();
    },
  },
});
console.log(`Executor on ${server.url}`);
