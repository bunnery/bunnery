// Candidate: an explicit literal, not frozen (readonly in the type).
import { measure } from "../harness";
import { BANS, read } from "./shared";
import type { Ban } from "./shared";

function merge(a: Ban, b: Ban): Readonly<Ban> {
  const winner = a.count >= b.count ? a : b;
  return {
    key: winner.key,
    action: winner.action,
    count: Math.max(a.count, b.count),
    createdAt: Math.min(a.createdAt, b.createdAt),
    expiresAt: winner.expiresAt,
  };
}
measure((i) => read(merge(BANS[i & 3], BANS[(i + 1) & 3])));
