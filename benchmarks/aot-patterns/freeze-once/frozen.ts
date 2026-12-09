// Current pattern: `Object.freeze()` the configuration once.
import { measure } from "../harness";
import { make, read } from "./shared";
import type { Limits } from "./shared";

const all: Limits[] = [];
for (let n = 0; n < 4; n++) all.push(Object.freeze(make(n)));
measure((i) => read(all[i & 3], i));
