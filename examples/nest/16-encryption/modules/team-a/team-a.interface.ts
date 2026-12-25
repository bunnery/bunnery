/** What team A's route takes and answers. */

/** A note a page sends. */
export interface TeamANote {
  /** The note's text. */
  text: string;
}

/** Which team opened the request, and what it read. */
export interface TeamASaved {
  /** The team whose keys opened it. */
  team: string;
  /** The note's text. */
  text: string;
}
