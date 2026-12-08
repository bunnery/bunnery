import { defineTransport } from "@kingsleyweb/bun-contract";
import { z } from "zod";

// A request carries a body; an answer carries a body back.
const api = defineTransport({
  name: "signup",
  inbound: { parts: ["body"] },
  outbound: { parts: ["body"] },
});

export const signUp = api.contract({
  inbound: {
    body: z.object({
      email: z.email(),
      name: z.string().min(2).max(50),
    }),
  },
  outbound: {
    body: z.object({ welcome: z.string() }),
  },
});
