// Candidate: copy the parsed value into an object of the program's own where it enters.
import { measure } from "../harness";
import { handle, OWN, TEXT } from "./shared";
import type { Order } from "./shared";

const raw = JSON.parse(TEXT) as Record<string, unknown>;
const all: Order[] = OWN.slice();
all.push({
  id: Number(raw.id),
  customer: String(raw.customer),
  total: Number(raw.total),
  note: String(raw.note),
});
measure((i) => handle(all[i & 7], i));
