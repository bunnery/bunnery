// Candidate: read the two fields where the kind is known, share only the arithmetic.
import { measure } from "../harness";
import { BANS, JOBS, KEYS, ROUTES } from "./shared";

function weigh(name: string, size: number): number {
  return name.length * 3 + size;
}
measure((i) => {
  const k = i & 1;
  const j = JOBS[k];
  const b = BANS[k];
  const y = KEYS[k];
  const r = ROUTES[k];
  return (
    weigh(j.name, j.size) +
    weigh(b.name, b.size) +
    weigh(y.name, y.size) +
    weigh(r.name, r.size) +
    i
  );
});
