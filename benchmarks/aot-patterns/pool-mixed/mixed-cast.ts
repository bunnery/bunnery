// Current pattern: a parsed value cast to the type and mixed with the program's own objects.
import { measure } from "../harness";
import { handle, OWN, TEXT } from "./shared";
import type { Order } from "./shared";

const all: Order[] = OWN.slice();
all.push(JSON.parse(TEXT) as Order);
measure((i) => handle(all[i & 7], i));
