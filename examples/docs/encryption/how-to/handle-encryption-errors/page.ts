import {
  createEncryptor,
  encryptedFetch,
  PlaintextReplyError,
} from "@bunnery/encryption";
import { z } from "zod";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const origin = "http://localhost:3000";
const direct = encryptedFetch(encryptor);

// A proxy on the way that sends each request elsewhere.
const moved = encryptedFetch(encryptor, {
  fetch: (request) => {
    const url = `${origin}/api/refunds`;
    return fetch(new Request(url, request));
  },
});

interface Options<Body> {
  body?: Body;
  send?: typeof direct;
}

const Refusal = z.object({ code: z.string().optional() });

// What to show the person for each kind of answer.
async function call<Body>(path: string, options: Options<Body> = {}) {
  const { body, send = direct } = options;
  const init =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        };
  try {
    const response = await send(origin + path, init);
    const text = await response.text();
    if (response.ok) return `Done: ${text}`;
    // Sealed: your server wrote it, for this request
    // or for a copy of it.
    if (response.encrypted) return `Refused: ${text}`;
    // Plain: anyone on the way could have written it.
    const refusal = Refusal.parse(JSON.parse(text || "{}"));
    const why = refusal.code ?? response.status;
    return `Not sent securely (${why}), try again`;
  } catch (error) {
    // A success in plain text: the route is not encrypted.
    if (error instanceof PlaintextReplyError) {
      return `Stop: a plain ${error.status} reply`;
    }
    throw error;
  }
}

const orders = "/api/orders";
console.log(await call(orders, { body: { quantity: 2 } }));
console.log(await call(orders, { body: { quantity: 0 } }));
const refund = { body: { order: 1 } };
console.log(await call("/api/refunds", refund));
const viaProxy = { body: { quantity: 1 }, send: moved };
console.log(await call(orders, viaProxy));
console.log(await call("/maintenance"));
console.log(await call("/hello"));
