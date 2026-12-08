import { defineTransport } from "@kingsleyweb/bun-contract";
import { z } from "zod";

// What an order message carries, in each direction.
const orders = defineTransport({
  name: "orders",
  inbound: { parts: ["data"] },
  outbound: { parts: ["result"] },
});

// The rules for each part.
export const placeOrder = orders.contract({
  inbound: {
    data: z.object({
      item: z.string().min(1),
      quantity: z.number().int().positive(),
      deliverOn: z.coerce.date(),
    }),
  },
  outbound: {
    result: z.object({ orderId: z.string() }),
  },
});
