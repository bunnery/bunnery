// Candidate: assign each known field the patch has as its own property.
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
    if (Object.hasOwn(patch, "status")) o.status = patch.status;
    if (Object.hasOwn(patch, "statusText")) o.statusText = patch.statusText;
    if (Object.hasOwn(patch, "headers")) o.headers = patch.headers;
    return this;
  }
}
measure((i) => read(new Res().option(PATCHES[i & 3]).options, i));
