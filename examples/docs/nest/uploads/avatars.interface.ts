/** What the app answers about a saved picture. */
export interface SavedAvatar {
  /** The file's name on the sender's computer. */
  name: string;
  /** Its size, in bytes. */
  size: number;
  /** What its bytes are, found by reading them. */
  type: string | undefined;
}
