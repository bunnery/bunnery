// Current pattern: `this.options = Object.assign(this.options, patch)`.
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
    this.options = Object.assign(this.options, patch);
    return this;
  }
}
measure((i) => read(new Res().option(PATCHES[i & 3]).options, i));
