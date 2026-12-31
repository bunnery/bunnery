import { createSseChannel } from "@bunnery/common/sse";

/** The price every listener sees. */
let price = 100;

/** One stream of events, shared by every listener. */
export const prices = createSseChannel({
  // What a newcomer gets first: the price right now.
  initial: () => [{ event: "price", data: { price } }],
  // The last 20 events, for a browser that reconnects.
  replay: 20,
});

/** Changes the price and tells every listener. */
export function setPrice(next: number) {
  price = next;
  return prices.send({ event: "price", data: { price } });
}
