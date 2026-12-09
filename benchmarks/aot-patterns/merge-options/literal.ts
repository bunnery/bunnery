// Candidate: an explicit literal naming every field.
import { measure } from "../harness";
import { DEFAULTS, INPUTS, use } from "./shared";
import type { Options } from "./shared";

function merge(user: Partial<Options>): Options {
  return {
    origin: user.origin ?? DEFAULTS.origin,
    maxAge: user.maxAge ?? DEFAULTS.maxAge,
    credentials: user.credentials ?? DEFAULTS.credentials,
    methods: user.methods ?? DEFAULTS.methods,
  };
}
measure((i) => use(merge(INPUTS[i & 3]), i));
