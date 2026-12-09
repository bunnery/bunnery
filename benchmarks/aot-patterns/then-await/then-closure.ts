// Candidate: `.then(() => …)`, the context taken from the closure.
import { measureAsync } from "../harness";
import { Ctx, finish, parse, PATHS, route } from "./shared";

await measureAsync((i) => {
  const c = new Ctx(PATHS[i & 3]);
  return Promise.resolve()
    .then(() => parse(c))
    .then(() => route(c))
    .then(() => finish(c, i));
});
