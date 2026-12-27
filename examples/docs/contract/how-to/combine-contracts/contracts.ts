import { defineTransport } from "@bunnery/contract";
import { z } from "zod";

// Each message carries headers and data; each answer a
// result.
export const queue = defineTransport({
  name: "queue",
  inbound: { parts: ["headers", "data"] },
  outbound: { parts: ["result"] },
});

// What every message on the queue carries.
export const shared = queue.contract({
  inbound: {
    headers: z.object({ tenant: z.string().min(1) }),
  },
});

// What the resize handler adds.
export const resize = queue.contract({
  inbound: {
    data: z.object({ width: z.number().int().positive() }),
  },
  outbound: { result: z.object({ url: z.url() }) },
});

// A second rule for headers the queue already checks.
export const bakeryOnly = queue.contract({
  inbound: {
    headers: z.object({ tenant: z.literal("bakery") }),
  },
});
