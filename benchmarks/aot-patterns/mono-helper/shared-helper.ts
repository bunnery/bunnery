// Current pattern: one helper over a structural type, called with every kind.
import { measure } from "../harness";
import { BANS, JOBS, KEYS, ROUTES } from "./shared";

function weigh(o: { name: string; size: number }): number {
  return o.name.length * 3 + o.size;
}
measure((i) => {
  const k = i & 1;
  return (
    weigh(JOBS[k]) + weigh(BANS[k]) + weigh(KEYS[k]) + weigh(ROUTES[k]) + i
  );
});
