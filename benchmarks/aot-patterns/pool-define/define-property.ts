// Current pattern: `Object.defineProperty` a hidden field onto some instances.
import { measure } from "../harness";
import { Ctx, PATHS, read } from "./shared";

function tag(c: Ctx, value: number): void {
  Object.defineProperty(c, "tag", {
    value,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}
function tagOf(c: Ctx): number {
  return ((c as unknown as { tag?: number }).tag ?? 0) | 0;
}
measure((i) => {
  const c = new Ctx(PATHS[i & 3]);
  c.size = i & 15;
  if ((i & 7) === 0) tag(c, i & 3);
  return read(c, i) + tagOf(c);
});
