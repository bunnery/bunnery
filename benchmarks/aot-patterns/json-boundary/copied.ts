// Candidate: parse, copy into the program's own objects once, then use.
import { measure } from "../harness";
import { BODIES, copy, summarise } from "./shared";
import type { Order } from "./shared";

measure((i) => summarise(copy(JSON.parse(BODIES[i & 7]) as Order)));
