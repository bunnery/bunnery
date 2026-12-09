/** Configuration built once and read on every call. */
export interface Limits {
  max: number;
  window: number;
  burst: number;
  name: string;
}
export function make(n: number): Limits {
  return { max: 100 + n, window: 60 * n, burst: n, name: `limit-${n}` };
}
export function read(l: Limits, i: number): number {
  return l.max + l.window + l.burst + l.name.length + i;
}
