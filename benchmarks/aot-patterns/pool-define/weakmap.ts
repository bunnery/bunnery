// Candidate: keep the side value in a `WeakMap` keyed by the instance.
import { measure } from "../harness";
import { Ctx, PATHS, read } from "./shared";

const TAGS = new WeakMap<Ctx, number>();
function tag(c: Ctx, value: number): void {
  TAGS.set(c, value);
}
function tagOf(c: Ctx): number {
  return TAGS.get(c) ?? 0;
}
measure((i) => {
  const c = new Ctx(PATHS[i & 3]);
  c.size = i & 15;
  if ((i & 7) === 0) tag(c, i & 3);
  return read(c, i) + tagOf(c);
});
