// Candidate: copy each option into a field of the class, once.
import { measure } from "../harness";
import { DEFAULTS, INPUTS } from "./shared";
import type { Options, Service } from "./shared";

class Cors implements Service {
  private readonly origin: string;
  private readonly maxAge: number;
  private readonly credentials: boolean;
  private readonly methods: string;
  constructor(user: Partial<Options>) {
    this.origin = user.origin ?? DEFAULTS.origin;
    this.maxAge = user.maxAge ?? DEFAULTS.maxAge;
    this.credentials = user.credentials ?? DEFAULTS.credentials;
    this.methods = user.methods ?? DEFAULTS.methods;
  }
  run(i: number): number {
    return (
      this.maxAge +
      this.origin.length +
      (this.credentials ? 1 : 0) +
      this.methods.length +
      i
    );
  }
}
const services: Cors[] = [];
for (const user of INPUTS) services.push(new Cors(user));
measure((i) => services[i & 3].run(i));
