/** The registry of partner certificates the app keeps, by thumbprint. */
import { Injectable } from "@nestjs/common";

@Injectable()
export class PartnersRegistry {
  /** The thumbprints allowed now; a rotation adds the new one before the old one goes. */
  #thumbprints: string[] = [];
  /** How many times the guard asked for the list. */
  asked = 0;

  /** The current list, as a guard's `thumbprints` function returns it. */
  current(): string[] {
    this.asked++;
    return [...this.#thumbprints];
  }

  /** Replaces the list. */
  set(thumbprints: string[]): void {
    this.#thumbprints = [...thumbprints];
  }
}
