// Candidate: declare the field on the class and assign it.
import { measure } from "../harness";
import { PATHS } from "./shared";

class Ctx {
  status = 200;
  size = 0;
  tag: number | undefined = undefined;
  constructor(public readonly path: string) {}
}
function read(c: Ctx, i: number): number {
  return c.status + c.size + c.path.length + i;
}
measure((i) => {
  const c = new Ctx(PATHS[i & 3]);
  c.size = i & 15;
  if ((i & 7) === 0) c.tag = i & 3;
  return read(c, i) + (c.tag ?? 0);
});
