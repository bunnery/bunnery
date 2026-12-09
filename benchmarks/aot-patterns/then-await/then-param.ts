// Current pattern: `.then((c) => …)`, the context arriving as the callback's argument.
import { measureAsync } from "../harness";
import { Ctx, finish, parse, PATHS, route } from "./shared";

await measureAsync((i) =>
  Promise.resolve(new Ctx(PATHS[i & 3]))
    .then((c) => parse(c))
    .then((c) => route(c))
    .then((c) => finish(c, i)),
);
