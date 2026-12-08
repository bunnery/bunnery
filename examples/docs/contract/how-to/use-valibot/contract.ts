import { defineTransport } from "@kingsleyweb/bun-contract";
import * as v from "valibot";

const orders = defineTransport({
  name: "orders",
  inbound: { parts: ["data"] },
});

export const placeOrder = orders.contract({
  inbound: {
    data: v.object({
      item: v.pipe(v.string(), v.minLength(1)),
      quantity: v.pipe(v.number(), v.integer(), v.minValue(1)),
    }),
  },
});
