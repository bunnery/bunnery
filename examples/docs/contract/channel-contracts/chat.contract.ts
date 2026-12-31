import type { StandardSchemaV1 as Schema } from "@bunnery/contract";
import { channelContract } from "@bunnery/contract";
import { z } from "zod";

// Schemas only: a browser bundle can import this file.
export const chat = channelContract({
  path: "/rooms/:room",
  // Checked before the connection opens.
  request: { query: z.object({ name: z.string().min(1) }) },
  // What a client sends. `join` carries no data.
  receives: {
    join: null,
    say: z.object({ text: z.string().min(1).max(200) }),
  },
  // What the server sends.
  sends: {
    said: z.object({ by: z.string(), text: z.string() }),
  },
  // A `say` is answered with a `said`.
  replies: { say: "said" },
});

// Each message's type, read from the contract.
type Receives = typeof chat.spec.receives;
type Sends = typeof chat.spec.sends;
export type Say = Schema.InferInput<Receives["say"]>;
export type Said = Schema.InferOutput<Sends["said"]>;
