/** Route records turned into summaries, as listing and docs code does. */
export class Route {
  constructor(
    public readonly method: string,
    public readonly path: string,
    public readonly params: number,
  ) {}
}
export interface Summary {
  key: string;
  weight: number;
}
export const ROUTES: Route[] = [
  new Route("GET", "/a", 0),
  new Route("POST", "/user/:id", 1),
  new Route("GET", "/r/:a/:b", 2),
  new Route("DELETE", "/x", 0),
];
export function summary(r: Route): Summary {
  return { key: r.method + r.path, weight: r.params + r.path.length };
}
export function total(list: Summary[], i: number): number {
  let sum = i;
  for (const s of list) sum += s.weight + s.key.length;
  return sum;
}
