/** What the price list answers. */
export interface Price {
  /** What is for sale. */
  item: string;
  /** Its price, in euros. */
  price: number;
  /** How many times the slow list has been read. */
  lookups: number;
}
