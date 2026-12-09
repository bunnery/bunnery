// Candidate: `int32` fields from "bun", with `| 0` on each store.
import type { int32 } from "bun";
import { measure } from "../harness";
import { TEXT } from "./shared";

class Cursor {
  line: int32 = 0;
  column: int32 = 0;
  offset: int32 = 0;
  advance(code: number): void {
    this.offset = (this.offset + 1) | 0;
    if (code === 10) {
      this.line = (this.line + 1) | 0;
      this.column = 0;
    } else {
      this.column = (this.column + 1) | 0;
    }
  }
}
measure((i) => {
  const c = new Cursor();
  for (let k = 0; k < TEXT.length; k++) c.advance(TEXT.charCodeAt(k));
  return c.line * 1000 + c.column + c.offset + i;
});
