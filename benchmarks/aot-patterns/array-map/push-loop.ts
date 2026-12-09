// Candidate: push into a new array in a `for…of` loop.
import { measure } from "../harness";
import { ROUTES, summary, total } from "./shared";
import type { Summary } from "./shared";

measure((i) => {
  const list: Summary[] = [];
  for (const r of ROUTES) list.push(summary(r));
  return total(list, i);
});
