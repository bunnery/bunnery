import { defineTransport } from "@bunnery/contract";
import { z } from "zod";

// A message to the worker carries `data`; its answer
// carries `result`.
const thread = defineTransport({
  name: "thumbnails",
  inbound: { parts: ["data"] },
  outbound: { parts: ["result"] },
});

const Side = z.number().int().positive().max(8000);

export const thumbnail = thread.contract({
  inbound: {
    data: z.object({ width: Side, height: Side }),
  },
  outbound: { result: z.object({ pixels: z.number() }) },
});
