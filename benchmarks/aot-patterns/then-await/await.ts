// Candidate: `async`/`await`.
import { measureAsync } from "../harness";
import { Ctx, finish, parse, PATHS, route } from "./shared";

async function one(i: number): Promise<number> {
  const c = new Ctx(PATHS[i & 3]);
  await null;
  parse(c);
  await null;
  route(c);
  await null;
  return finish(c, i);
}
await measureAsync(one);
