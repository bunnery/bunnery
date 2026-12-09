// Candidate: bodies parsed once and copied once into one shape.
import { measure } from "../harness";
import { BODIES, copy, summarise } from "./shared";
import type { Order } from "./shared";

const orders: Order[] = [];
for (const body of BODIES) orders.push(copy(JSON.parse(body) as Order));
measure((i) => summarise(orders[i & 7]));
