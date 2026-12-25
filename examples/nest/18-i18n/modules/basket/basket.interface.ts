/** What `GET /basket` answers. */
export interface BasketView {
  /** The reader's language. */
  locale: string;
  /** How many items, in that language. */
  items: string;
}
