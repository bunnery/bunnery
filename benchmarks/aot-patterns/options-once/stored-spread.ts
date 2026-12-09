// Current pattern: keep `{ ...DEFAULTS, ...options }` and read it per call.
import { measure } from "../harness";
import { DEFAULTS, INPUTS } from "./shared";
import type { Options, Service } from "./shared";

class Cors implements Service {
  private options: Options;
  constructor(user: Partial<Options>) {
    this.options = { ...DEFAULTS, ...user };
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
