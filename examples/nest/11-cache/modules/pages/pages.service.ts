/** Counts each route's runs, and names the cookies the cache does not count. */
import { Injectable } from "@nestjs/common";

/** Analytics and consent cookies: a request carrying only these is cached like a cookie-less one. */
export const IGNORED_COOKIES = ["cookie_consent", /^_ga/];

@Injectable()
export class PagesService {
  /** Runs per route name. */
  readonly #runs = new Map<string, number>();

  /** Counts a run of `name`, answering the count. */
  run(name: string): number {
    const n = (this.#runs.get(name) ?? 0) + 1;
    this.#runs.set(name, n);
    return n;
  }
}
