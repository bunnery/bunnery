// Current pattern: `options = {}`, fields added when first set.
import { measure } from "../harness";
import { read } from "./shared";
import type { Init } from "./shared";

class Res {
  options: Init = {};
  status(code: number): this {
    this.options.status = code;
    return this;
  }
  reason(text: string): this {
    this.options.statusText = text;
    return this;
  }
}
measure((i) => {
  const res = new Res();
  if (i & 1) res.status(201);
  if (i & 2) res.reason("Created");
  return read(res.options, i);
});
