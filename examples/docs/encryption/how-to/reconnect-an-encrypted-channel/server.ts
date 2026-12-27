import { BunHttpAdapter, defineChannel } from "@bunnery/common";
import { createDecryptor } from "@bunnery/encryption/server";
import { payments } from "./channel";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });
const channel = defineChannel(payments);

// How many times each payment id was charged.
// In your app: a table with the id as its primary key.
const charged = new Map<string, number>();

// A stand-in for a bad network: the connection is cut
// after these are charged, before the reply leaves.
const cutAfter = new Set(["order-1", "order-2"]);

const handlers = channel.handler(
  {
    pay(ws, { id, amount }) {
      const before = charged.get(id);
      if (before !== undefined) {
        console.log(`Already charged ${id}`);
        return { id, charges: before };
      }
      charged.set(id, 1);
      console.log(`Charged ${id}: ${amount}`);
      if (cutAfter.delete(id)) ws.close(1012, "restart");
      return { id, charges: 1 };
    },
  },
  { decryptor },
);

const app = new BunHttpAdapter();
app.ws(channel.path, channel.checks(), handlers);

await app.listen(3000);
console.log("Listening on http://localhost:3000");
