// Candidate: the same objects, not frozen (readonly in the type only).
import { measure } from "../harness";
import { make, read } from "./shared";
import type { Limits } from "./shared";

const all: Readonly<Limits>[] = [];
for (let n = 0; n < 4; n++) all.push(make(n));
measure((i) => read(all[i & 3], i));
