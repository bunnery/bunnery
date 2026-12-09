// Candidate: hand `new Response()` a fresh literal of the fields.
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
    const o = this.options;
    const response = new Response(null, {
      status: o.status,
      statusText: o.statusText,
      headers: o.headers,
    });
    return read(this.options, i) + response.status;
  }
}
measure((i) => new Res().send(i));
