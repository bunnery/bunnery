/** What the notes routes take and answer. */

/** A note a page sends. */
export interface Note {
  /** The note's text. */
  text: string;
}

/** What a note is answered with. */
export interface Saved {
  /** The note's text, as the handler read it. */
  saved: string;
}

/** How many requests the module's keys have opened, read through `DECRYPTOR`. */
export interface KeyReport {
  /** Requests and values opened so far, over every key. */
  opened: () => number;
}
