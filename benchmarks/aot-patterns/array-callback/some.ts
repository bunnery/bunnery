// Current pattern: `list.some((entry) => matches(origin, entry))`.
import { measure } from "../harness";
import { LIST, matches, ORIGINS, PRIMARY } from "./shared";

function allowed(origin: string): boolean {
  return (
    matches(origin, PRIMARY) || LIST.some((entry) => matches(origin, entry))
  );
}
measure((i) => (allowed(ORIGINS[i & 3]) ? 1 : 0) + i);
