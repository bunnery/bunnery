import type { SseChannelTransport } from "@bunnery/common/sse";
import process from "node:process";
import { BunHttpAdapter, createSseChannel, validate } from "@bunnery/common";
import { RedisClient } from "bun";
import { z } from "zod";

const local = "redis://127.0.0.1:6379";
const url = process.env.REDIS_URL ?? local;
const port = Number(process.env.PORT ?? 3000);
const topic = "bakery-news";

// One connection publishes; a second one only listens,
// since a subscribed Redis connection can do nothing else.
const publisher = new RedisClient(url);
const listener = new RedisClient(url);

// One piece of news, and the envelope another copy sends it in.
const News = z.object({ text: z.string().min(1).max(500) });
const Envelope = z.object({
  origin: z.string(),
  topic: z.string().optional(),
  message: z.object({
    event: z.literal("news"),
    data: News,
    id: z.union([z.string(), z.number()]).optional(),
  }),
});

// Text from the bus is checked before it is delivered.
function envelope(text: string) {
  try {
    return Envelope.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

// Carries each event to every other copy of the app.
const redis: SseChannelTransport = {
  publish: async (envelope) => {
    const text = JSON.stringify(envelope);
    await publisher.publish(topic, text);
  },
  subscribe: (deliver) => {
    const read = (text: string) => {
      const checked = envelope(text);
      if (checked) deliver(checked);
    };
    void listener.subscribe(topic, read);
    return () => void listener.unsubscribe(topic, read);
  },
};

// replay: a visitor who reconnects to any copy gets what
// it missed, from the last 100 events.
const news = createSseChannel({
  replay: 100,
  transport: redis,
});

const app = new BunHttpAdapter();
app.get("/news", news.handler());
app.post("/news", validate({ body: News }), (req, res) => {
  void news.send({ event: "news", data: req.body });
  return res.status(202).end();
});

await app.listen(port);
console.log(`Listening on ${app.url}`);
