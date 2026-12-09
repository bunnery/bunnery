/** A request context passed through three asynchronous steps. */
export class Ctx {
  status = 0;
  size = 0;
  constructor(public readonly path: string) {}
}
export function parse(c: Ctx): Ctx {
  c.size = c.path.length;
  return c;
}
export function route(c: Ctx): Ctx {
  c.status = c.size > 3 ? 200 : 404;
  return c;
}
export function finish(c: Ctx, i: number): number {
  return c.status + c.size + i;
}
export const PATHS = ["/a", "/user/42", "/static", "/r9/7"];
