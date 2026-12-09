/** A request context; some contexts get a tag attached on the side, as an error carries its request. */
export class Ctx {
  status = 200;
  size = 0;
  constructor(public readonly path: string) {}
}
export const PATHS = ["/a", "/user/42", "/static", "/r9/7"];
export function read(c: Ctx, i: number): number {
  return c.status + c.size + c.path.length + i;
}
