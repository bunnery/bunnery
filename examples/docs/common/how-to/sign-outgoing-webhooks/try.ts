import { env } from "node:process";
import { z } from "zod";
import { signed } from "./sender";

// The receiver accepts the new secret and the one before it.
const NEW = "demo-secret-2";
const OLD = "demo-secret-1";
env.WEBHOOK_SECRET = NEW;
env.WEBHOOK_PREVIOUS_SECRET = OLD;
const { app } = await import("./receiver");

async function deliver(init: RequestInit) {
  const answer = await app.fetch("/webhooks", init);
  const text = await answer.text();
  console.log(`${answer.status} ${text}`.trim());
}

// Only the code: the message counts the seconds, which vary.
const Refusal = z.object({ code: z.string() });
async function refusal(init: RequestInit) {
  const answer = await app.fetch("/webhooks", init);
  const { code } = Refusal.parse(await answer.json());
  console.log(`${answer.status} ${code}`);
}

const type = "order.paid";
const event = { type, id: "ord_1", amount: 42 } as const;
const first = await signed(event, NEW);
await deliver(first);
await deliver(first); // the same request, sent again

// A sender still on the old secret.
await deliver(await signed({ ...event, id: "ord_2" }, OLD));

// The body changed after it was signed.
const third = await signed({ ...event, id: "ord_3" }, NEW);
const changed = third.body.replace("42", "4200");
await deliver({ ...third, body: changed });

// Signed ten minutes ago.
const tenMinutesAgo = Date.now() - 10 * 60_000;
const late = { ...event, id: "ord_4" };
await refusal(await signed(late, NEW, tenMinutesAgo));
