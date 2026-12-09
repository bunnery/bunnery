// Candidate: assign each known field the patch names (`in`).
import { measure } from "../harness";
import { PATCHES, read } from "./shared";
import type { Init } from "./shared";

class Res {
  options: Init = {
    status: undefined,
    statusText: undefined,
    headers: undefined,
  };
  option(patch: Partial<Init>): this {
    const o = this.options;
    if ("status" in patch) o.status = patch.status;
    if ("statusText" in patch) o.statusText = patch.statusText;
    if ("headers" in patch) o.headers = patch.headers;
    return this;
  }
}
measure((i) => read(new Res().option(PATCHES[i & 3]).options, i));
