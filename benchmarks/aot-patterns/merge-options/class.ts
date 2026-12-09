// Candidate: a class whose constructor assigns every field.
import { measure } from "../harness";
import { DEFAULTS, INPUTS, use } from "./shared";
import type { Options } from "./shared";

class Resolved implements Options {
  origin: string;
  maxAge: number;
  credentials: boolean;
  methods: string;
  constructor(user: Partial<Options>) {
    this.origin = user.origin ?? DEFAULTS.origin;
    this.maxAge = user.maxAge ?? DEFAULTS.maxAge;
    this.credentials = user.credentials ?? DEFAULTS.credentials;
    this.methods = user.methods ?? DEFAULTS.methods;
  }
}
measure((i) => use(new Resolved(INPUTS[i & 3]), i));
