// Current pattern: `new Response(body, this.options)`, the object itself.
import { measure } from "../harness";
import { read } from "./shared";
import type { Init } from "./shared";

class Res {
  options: Init = {
    status: undefined,
    statusText: undefined,
    headers: undefined,
  };
  send(i: number): number {
    this.options.status = 200 + (i & 3);
    const response = new Response(null, this.options);
    return read(this.options, i) + response.status;
  }
}
measure((i) => new Res().send(i));
