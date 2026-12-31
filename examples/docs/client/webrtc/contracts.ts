import { channelContract } from "@bunnery/common/contract";
import { signallingContract } from "@bunnery/common/lib/webrtc/signalling";
import { z } from "zod";

// How peers find each other: offers, answers and candidates.
export const signalling = signallingContract({ path: "/rtc/:room" });

// What the peers say to each other, once connected.
export const game = channelContract({
  path: "/dc/game",
  receives: {
    move: z.object({ x: z.number().int(), y: z.number().int() }),
    ping: z.object({ at: z.number() }),
  },
  sends: {
    moved: z.object({ by: z.string(), x: z.number(), y: z.number() }),
    pong: z.object({ at: z.number() }),
  },
  replies: { ping: "pong" },
});
