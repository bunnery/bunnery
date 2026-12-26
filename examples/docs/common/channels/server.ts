import { BunHttpAdapter, defineChannel } from "@bunnery/common";
import { z } from "zod";

const chat = defineChannel({
  path: "/rooms/:room",
  // Checked before the connection opens.
  request: { query: z.object({ name: z.string().min(1) }) },
  // What a client may send.
  // null: a message with no data.
  receives: {
    join: null,
    say: z.object({ text: z.string().min(1).max(500) }),
  },
  // What the server sends back.
  sends: { said: z.object({ by: z.string(), text: z.string() }) },
  // A `say` is answered with a `said`, carrying the same id.
  replies: { say: "said" },
});

const app = new BunHttpAdapter();

app.ws(
  chat.path,
  chat.checks(),
  chat.handler<{ name: string }>({
    join(ws) {
      ws.subscribe(`room:${ws.data.params.room}`);
    },
    say(ws, msg) {
      const line = { by: ws.data.custom.name, text: msg.text };
      const topic = `room:${ws.data.params.room}`;
      void chat.publish(ws, topic, "said", line);
      return line;
    },
  }),
  chat.options((req) => ({
    custom: { name: String(req.query.name) },
  })),
);

await app.listen(3000);
console.log(`Listening on ${app.url}`);
