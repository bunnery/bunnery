// Candidate: `String(request.url)` once, where it is read.
import { measure } from "../harness";
import { REQUESTS } from "./shared";

class Req {
  constructor(readonly request: Request) {}
  path(): number {
    const url = String(this.request.url);
    const hostStart = url.charCodeAt(4) === 58 ? 7 : 8;
    const hash = url.indexOf("#", hostStart);
    const end = hash === -1 ? url.length : hash;
    let query = url.indexOf("?", hostStart);
    if (query >= end) query = -1;
    const pathStart = url.indexOf("/", hostStart);
    return pathStart * 1000 + (query === -1 ? end : query) + url.length;
  }
}
const reqs: Req[] = [];
for (const r of REQUESTS) reqs.push(new Req(r));
measure((i) => reqs[i & 3].path() + i);
