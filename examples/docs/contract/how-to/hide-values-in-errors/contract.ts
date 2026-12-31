import { defineTransport } from "@bunnery/contract";
import { z } from "zod";

const api = defineTransport({
  name: "invites",
  inbound: { parts: ["body"] },
  outbound: { parts: ["body"] },
});

// Seats for each guest, keyed by the guest's email.
const Seats = z.record(z.email(), z.number().int().min(1));

export const invite = api.contract({
  inbound: {
    body: z.strictObject({
      event: z.string(),
      seats: Seats,
    }),
  },
  outbound: { body: z.object({ sent: z.number() }) },
});
