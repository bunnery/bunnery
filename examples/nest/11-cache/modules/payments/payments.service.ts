/** The payments' work, and the scope their keys are kept under. */
import type { AuthedRequest } from "./payments.interface";
import { Injectable } from "@nestjs/common";

/**
 * `@Idempotent()`'s `scope`: whose keys these are, the user the guard set.
 * `undefined` (no user) is answered `401`.
 */
export const byUser = (req: AuthedRequest): string | undefined => req.user;

/** Counts each route's runs, and holds the slow route until it is let go. */
@Injectable()
export class PaymentsService {
  /** Runs per route name. */
  readonly runs = new Map<string, number>();
  /** Lets the slow route's pending run finish. */
  #release: (() => void) | undefined;

  /** Counts a run of `name`, answering the count. */
  run(name: string): number {
    const n = (this.runs.get(name) ?? 0) + 1;
    this.runs.set(name, n);
    return n;
  }

  /** How many times `name` ran. */
  count(name: string): number {
    return this.runs.get(name) ?? 0;
  }

  /** Runs `slow` once more, finishing only when `release()` is called. */
  async slow(): Promise<number> {
    const n = this.run("slow");
    await new Promise<void>((resolve) => {
      this.#release = resolve;
    });
    return n;
  }

  /** Lets the pending slow run finish. */
  release(): void {
    this.#release?.();
  }
}
