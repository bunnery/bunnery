// Keep the caller's own object and apply defaults at each read.
import { measure } from "../harness";
import { DEFAULTS, INPUTS } from "./shared";
import type { Options, Service } from "./shared";

class Cors implements Service {
  private options: Partial<Options>;
  constructor(user: Partial<Options>) {
    this.options = user;
  }
  run(i: number): number {
    const o = this.options;
    return (
      (o.maxAge ?? DEFAULTS.maxAge) +
      (o.origin ?? DEFAULTS.origin).length +
      ((o.credentials ?? DEFAULTS.credentials) ? 1 : 0) +
      (o.methods ?? DEFAULTS.methods).length +
      i
    );
  }
}
const services: Cors[] = [];
for (const user of INPUTS) services.push(new Cors(user));
measure((i) => services[i & 3].run(i));
