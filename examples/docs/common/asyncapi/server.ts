import { BunHttpAdapter, defineChannel, sse, validate } from "@bunnery/common";
import { docsRouter, generateAsyncApi } from "@bunnery/common/lib/docs";
import { z } from "zod";

export const app = new BunHttpAdapter();

const Room = z.object({ room: z.string().regex(/^[a-z-]+$/) });
const Said = z.object({ by: z.string(), text: z.string() });

// A WebSocket channel: what a client sends, what it gets.
const chat = defineChannel({
  path: "/rooms/:room",
  request: { params: Room },
  receives: { say: z.object({ text: z.string().max(200) }) },
  sends: { said: Said },
  replies: { say: "said" },
  // For clients that cannot hold a socket open.
  fallback: "/rooms/:room/events",
  meta: { name: "chat", description: "A chat room" },
});

app.ws(
  chat.path,
  chat.checks(),
  chat.handler({ say: (_ws, msg) => ({ by: "you", ...msg }) }),
  chat.options(),
);

// The same messages as server-sent events.
const events = sse({ said: Said });
const stream = { content: { "text/event-stream": events } };
app.get(
  "/rooms/:room/events",
  validate({ params: Room }, { responses: { 200: stream } }),
  (_req, res) => {
    const writer = res.sse({ contract: events });
    const said = { by: "bot", text: "welcome" };
    void writer.send({ event: "said", data: said });
    void writer.close();
  },
);

// The document, made from the routes, and a page showing it.
const info = { title: "Bakery chat", version: "1.0.0" };
app.use(
  "/docs",
  docsRouter({
    asyncapi: () => generateAsyncApi(app, info).document,
    // The page at /docs/asyncapi, off unless you ask for it.
    viewer: { asyncapi: "asyncapi" },
  }),
);

if (import.meta.main) {
  await app.listen(3000);
  console.log(`AsyncAPI page: ${app.url}docs/asyncapi`);
}
