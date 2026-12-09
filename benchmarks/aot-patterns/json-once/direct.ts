// Current pattern: bodies parsed once, the parsed objects read on every call.
import { measure } from "../harness";
import { BODIES, summarise } from "./shared";
import type { Order } from "./shared";

const orders: Order[] = [];
for (const body of BODIES) orders.push(JSON.parse(body) as Order);
measure((i) => summarise(orders[i & 7]));
