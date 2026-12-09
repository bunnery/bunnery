// Current pattern: `number` fields.
import { measure } from "../harness";
import { TEXT } from "./shared";

class Cursor {
  line = 0;
  column = 0;
  offset = 0;
  advance(code: number): void {
    this.offset = this.offset + 1;
    if (code === 10) {
      this.line = this.line + 1;
      this.column = 0;
    } else {
      this.column = this.column + 1;
    }
  }
}
measure((i) => {
  const c = new Cursor();
  for (let k = 0; k < TEXT.length; k++) c.advance(TEXT.charCodeAt(k));
  return c.line * 1000 + c.column + c.offset + i;
});
