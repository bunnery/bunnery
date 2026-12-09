// Current pattern: `Object.freeze({ ...winner, ...overrides })`.
import { measure } from "../harness";
import { BANS, read } from "./shared";
import type { Ban } from "./shared";

function merge(a: Ban, b: Ban): Ban {
  const winner = a.count >= b.count ? a : b;
  return Object.freeze({
    ...winner,
    count: Math.max(a.count, b.count),
    createdAt: Math.min(a.createdAt, b.createdAt),
  });
}
measure((i) => read(merge(BANS[i & 3], BANS[(i + 1) & 3])));
