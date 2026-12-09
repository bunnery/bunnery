// Candidate: one fixed-shape internal object, built once from a literal.
import { measure } from "../harness";
import { DEFAULTS, INPUTS } from "./shared";
import type { Options, Service } from "./shared";

class Cors implements Service {
  private readonly options: Options;
  constructor(user: Partial<Options>) {
    this.options = {
      origin: user.origin ?? DEFAULTS.origin,
      maxAge: user.maxAge ?? DEFAULTS.maxAge,
      credentials: user.credentials ?? DEFAULTS.credentials,
      methods: user.methods ?? DEFAULTS.methods,
    };
  }
  run(i: number): number {
    const o = this.options;
    return (
      o.maxAge +
      o.origin.length +
      (o.credentials ? 1 : 0) +
      o.methods.length +
      i
    );
  }
}
const services: Cors[] = [];
for (const user of INPUTS) services.push(new Cors(user));
measure((i) => services[i & 3].run(i));
