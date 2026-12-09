// Candidate: a copy function naming every field.
import { measure } from "../harness";
import { read, STORE } from "./shared";
import type { Marker } from "./shared";

function copy(m: Marker): Marker {
  return {
    id: m.id,
    queue: m.queue,
    attempts: m.attempts,
    tags: m.tags.slice(),
    at: m.at,
  };
}
measure((i) => read(copy(STORE[i & 3])));
