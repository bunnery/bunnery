import { defineTransport } from "@bunnery/contract";
import { z } from "zod";

// Events from the shop, picked by their `type`.
const events = defineTransport({
  name: "shop-events",
  inbound: { key: "type", parts: ["data"] },
  outbound: { parts: [] },
});

export const shop = events.contract({
  inbound: {
    signup: { data: z.object({ email: z.email() }) },
    order: {
      data: z.object({
        item: z.string().min(1),
        quantity: z.number().int().positive(),
      }),
    },
  },
});
