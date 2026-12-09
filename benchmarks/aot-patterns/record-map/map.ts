// Candidate: `Map<string, Entry>`.
import { measure } from "../harness";
import { entry, NAMES } from "./shared";
import type { Entry } from "./shared";

const table = new Map<string, Entry>();
for (let k = 0; k < 16; k++) table.set(NAMES[k], entry(k));
measure((i) => {
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    const e = table.get(NAMES[(i + j * 5) & 15]);
    if (e) sum += e.n + e.label.length;
  }
  return sum;
});
