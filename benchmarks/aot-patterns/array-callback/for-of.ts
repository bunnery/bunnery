// Candidate: a `for…of` loop.
import { measure } from "../harness";
import { LIST, matches, ORIGINS, PRIMARY } from "./shared";

function allowed(origin: string): boolean {
  if (matches(origin, PRIMARY)) return true;
  for (const entry of LIST) {
    if (matches(origin, entry)) return true;
  }
  return false;
}
measure((i) => (allowed(ORIGINS[i & 3]) ? 1 : 0) + i);
