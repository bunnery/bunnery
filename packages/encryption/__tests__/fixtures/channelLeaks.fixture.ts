/**
 * The program `channelLeaks.test.ts` runs in production mode, where
 * @bunnery/common logs: it sends a secret through everything a channel does,
 * encrypted or (`plain`, the control) not, and writes what could be seen on
 * the way to a file. Its output is both sides' log.
 */
import { Buffer } from "node:buffer";
import process from "node:process";
import { createClient } from "@bunnery/client";
import { channel } from "@bunnery/client/channel";
import {
  BunHttpAdapter,
  channelContract,
  defineChannel,
} from "@bunnery/common";
import { z } from "zod";
import { createEncryptor } from "../../lib";
import { createDecryptor } from "../../lib/server";
import { proxyTo, until } from "../channelHelpers";
import { pair } from "../helpers";

const [mode, secret, reply, output] = process.argv.slice(2);
const encrypted = mode === "encrypted";

const contract = channelContract({
  path: "/pay/:shop",
  receives: {
    pay: z.object({ card: z.string() }),
    bad: z.strictObject({ card: z.enum(["a", "b"]) }),
    fail: z.object({ card: z.string() }),
    watch: null,
  },
  sends: { paid: z.object({ receipt: z.string() }) },
  replies: { pay: "paid", bad: "paid", fail: "paid" },
  encrypted,
});
const keys = pair();
let loads = 0;
/** Keys that cannot be loaded the first time. */
const loadKeys = async () => {
  if (loads++ === 0) throw new Error("the vault is down");
  return keys.privateKey;
};
const served = defineChannel(contract);
const adapter = new BunHttpAdapter(0, { logger: console });
adapter.ws(
  served.path,
  served.handler(
    {
      pay: () => ({ receipt: reply }),
      bad: () => ({ receipt: reply }),
      fail() {
        throw new Error("the payment service is down");
      },
      watch(ws) {
        ws.subscribe("receipts");
      },
    },
    encrypted ? { decryptor: createDecryptor({ keys: loadKeys }) } : undefined,
  ),
);
const { port } = await adapter.listen(0);
const proxy = proxyTo(Number(port));

const errors: string[] = [];
const outcomes: Record<string, string> = {};
const room = channel(
  createClient({ baseUrl: `http://127.0.0.1:${proxy.port}` }),
  contract as never,
  {
    params: { shop: "a" },
    validate: false,
    reconnect: { initialMs: 5, maxMs: 10 },
    ...(encrypted
      ? { encryptor: createEncryptor({ publicKeys: keys.publicKey }) }
      : {}),
  } as never,
) as unknown as {
  request: (type: string, data: unknown, options: object) => Promise<unknown>;
  send: (type: string) => void;
  on: (type: string, run: (data: unknown) => void) => void;
  close: () => void;
  state: string;
};
const ask = async (name: string, type: string, data: unknown) => {
  try {
    await room.request(type, data, { timeout: 1_000 });
    outcomes[name] = "answered";
  } catch (error) {
    errors.push(
      Bun.inspect(error, { depth: 10 }),
      JSON.stringify(Object.entries(new Object(error))),
    );
    outcomes[name] = (error as Error).name;
  }
};
await until(() => room.state === "open");
await ask("success", "pay", { card: secret });
await ask("invalid data", "bad", { card: secret, [secret]: 1 });
await ask("another type", "pay", secret);
await ask("a handler that throws", "fail", { card: secret });
let heard = 0;
room.on("paid", () => void heard++);
room.send("watch");
await until(() => {
  void served.publish(adapter.server as never, "receipts", "paid", {
    receipt: reply,
  });
  return heard > 0;
});
outcomes.published = "heard";
// Broken on the way, in each direction: the connection ends. A plain one
// would not notice.
for (const to of encrypted ? (["server", "client"] as const) : []) {
  proxy.change = ({ to: way, data }) => {
    if (way !== to) return [data];
    proxy.change = ({ data: later }) => [later];
    const bytes = new Uint8Array(data as Uint8Array);
    bytes[0] ^= 1;
    return [bytes];
  };
  await ask(`damaged, to the ${to}`, "pay", { card: secret });
  await until(() => room.state === "open");
}
room.close();
await Bun.sleep(20);
// The control of the log and the errors: what finding one looks like.
if (mode === "plain") {
  console.error("control", { card: secret, receipt: reply });
  errors.push(
    Bun.inspect(new Error("x", { cause: new Error(secret + reply) })),
  );
}
await Bun.write(
  output,
  JSON.stringify({
    outcomes,
    errors,
    closes: proxy.closes,
    wire: proxy.wire.map(({ data }) =>
      typeof data === "string" ? data : Buffer.from(data).toString("latin1"),
    ),
  }),
);
process.exit(0);
