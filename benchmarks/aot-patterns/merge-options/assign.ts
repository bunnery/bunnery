// `Object.assign({}, DEFAULTS, options)` on every call.
import { measure } from "../harness";
import { DEFAULTS, INPUTS, use } from "./shared";
import type { Options } from "./shared";

function merge(user: Partial<Options>): Options {
  return Object.assign({}, DEFAULTS, user);
}
measure((i) => use(merge(INPUTS[i & 3]), i));
