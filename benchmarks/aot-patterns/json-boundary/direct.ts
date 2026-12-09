// Current pattern: parse each body and use what `JSON.parse` returned.
import { measure } from "../harness";
import { BODIES, summarise } from "./shared";
import type { Order } from "./shared";

measure((i) => summarise(JSON.parse(BODIES[i & 7]) as Order));
