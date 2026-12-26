import { readSse } from "@bunnery/common/sse";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });
const secureFetch = encryptedFetch(encryptor);
const base = "http://localhost:3000/api/order";

// When each piece arrived, to see that they came apart.
const times: number[] = [];
const show = (text: string) => {
  times.push(performance.now());
  console.log(text);
};

// Lines of JSON: read the body as it arrives.
const lines = await secureFetch(`${base}/lines`);
const decoder = new TextDecoderStream();
const text = lines.body!.pipeThrough(decoder);
let rest = "";
for await (const piece of text) {
  const parts = (rest + piece).split("\n");
  rest = parts.pop() ?? "";
  for (const line of parts) show(`Line: ${line}`);
}

// Server-sent events: EventSource cannot decrypt.
const events = await secureFetch(`${base}/events`);
for await (const item of readSse(events.body!)) {
  if (item.kind === "event") show(`Event: ${item.data}`);
}

const gaps = times.slice(1).map((t, i) => t - times[i]!);
const apart = gaps.every((gap) => gap > 250);
console.log("One at a time:", apart);
