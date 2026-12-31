import { Injectable } from "@nestjs/common";

/** A singleton the jobs report to, so main.ts knows when they are done. */
@Injectable()
export class Sent {
  readonly lines: string[] = [];
  #wake = () => {};

  record(line: string): void {
    this.lines.push(line);
    this.#wake();
  }

  /** Resolves once `count` jobs have reported. */
  async until(count: number): Promise<void> {
    while (this.lines.length < count) {
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
  }
}
