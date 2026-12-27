import { defineTransport } from "@bunnery/contract";
import { z } from "zod";

// One JSON object per datagram, picked by its `type`.
const udp = defineTransport({
  name: "udp-stock",
  inbound: { key: "type", parts: ["payload"] },
  outbound: { key: "type", parts: ["payload"] },
});

const Item = z.string().min(1).max(40);

export const stock = udp.contract({
  // What the server receives.
  inbound: {
    "stock.ask": { payload: z.object({ item: Item }) },
  },
  // What the server sends back.
  outbound: {
    "stock.left": {
      payload: z.object({
        item: Item,
        left: z.number().int().min(0),
      }),
    },
  },
});
