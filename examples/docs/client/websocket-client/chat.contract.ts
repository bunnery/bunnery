import { channelContract } from "@bunnery/contract";
import { z } from "zod";

// One module for the server and the browser: it holds
// schemas only, no server code.
export const chat = channelContract({
  path: "/rooms/:room",
  // What a client sends. `join` and `typing` carry no
  // data.
  receives: {
    join: null,
    say: z.object({ text: z.string().min(1).max(200) }),
    typing: null,
  },
  // What the server sends.
  sends: {
    joined: z.object({ room: z.string() }),
    said: z.object({ by: z.string(), text: z.string() }),
    someoneTyping: z.object({ by: z.string() }),
  },
  // A `join` is answered with `joined`, a `say` with
  // `said`.
  replies: { join: "joined", say: "said" },
});
