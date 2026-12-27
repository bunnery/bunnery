import { createClient } from "@bunnery/client";
import { channel, DisconnectedError } from "@bunnery/client/channel";
import { createEncryptor } from "@bunnery/encryption";
import { payments } from "./channel";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const baseUrl = "http://localhost:3000";
const api = createClient({ baseUrl });

const states: string[] = [];
let opens = 0;
const pay = channel(api, payments, {
  encryptor,
  reconnect: { initialMs: 200, maxMs: 200 },
  // After every open: send your subscriptions again.
  resubscribe: () => void opens++,
});
pay.on("$state", (state) => void states.push(state));

// With retry: sent again on the next connection.
const retry = { retry: true };
const one = { id: "order-1", amount: 1500 };
const first = await pay.request("pay", one, retry);
console.log(`order-1: ${first.charges} charge`);

// Without retry: it fails, and nobody knows if it ran.
const two = { id: "order-2", amount: 900 };
try {
  await pay.request("pay", two);
} catch (error) {
  if (!(error instanceof DisconnectedError)) throw error;
  console.log(`order-2: disconnected, ${error.code}`);
}
// So ask again, with the same id.
const again = await pay.request("pay", two);
console.log(`order-2: ${again.charges} charge`);

console.log(`Connections: ${opens}`);
console.log(states.join(" → "));
pay.close();
