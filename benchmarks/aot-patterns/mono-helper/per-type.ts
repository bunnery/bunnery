// Candidate: one helper per kind (each call site sees one shape).
import { measure } from "../harness";
import { BANS, JOBS, KEYS, ROUTES } from "./shared";
import type { Ban, Job, Key, Route } from "./shared";

function weighJob(o: Job): number {
  return o.name.length * 3 + o.size;
}
function weighBan(o: Ban): number {
  return o.name.length * 3 + o.size;
}
function weighKey(o: Key): number {
  return o.name.length * 3 + o.size;
}
function weighRoute(o: Route): number {
  return o.name.length * 3 + o.size;
}
measure((i) => {
  const k = i & 1;
  return (
    weighJob(JOBS[k]) +
    weighBan(BANS[k]) +
    weighKey(KEYS[k]) +
    weighRoute(ROUTES[k]) +
    i
  );
});
