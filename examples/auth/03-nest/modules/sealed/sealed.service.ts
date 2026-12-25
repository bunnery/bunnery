/** A limit for `before`: it refuses a request before anything is decrypted. */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";

/** A limit of `max` requests in all, and how many it let through. */
export function requestLimit(max: number): {
  /** The handler for `AuthModule`'s `before`. */
  handler: (req: BunRequest, res: BunResponse, next: NextFunction) => void;
  /** How many requests reached it. */
  seen: () => number;
} {
  let seen = 0;
  return {
    handler: (_req, res, next) => {
      seen += 1;
      if (seen > max) {
        res
          .status(429)
          .setHeader("retry-after", "60")
          .json({ code: "LIMITED" });
        return;
      }
      next();
    },
    seen: () => seen,
  };
}
