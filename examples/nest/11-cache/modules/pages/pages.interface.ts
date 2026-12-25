/** What the cached pages answer. */

/** A page: which run of its handler made it. */
export interface Page {
  /** The handler's run that made this answer. */
  run: number;
}

/** A page for one visitor: whose it is, and which run made it. */
export interface VisitorPage extends Page {
  /** The `session` or `name` cookie it was made for, or the default. */
  for: string;
}
