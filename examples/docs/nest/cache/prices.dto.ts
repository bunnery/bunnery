/** What a caller sends to change a price. */
export class ChangePriceDto {
  /** What is for sale. */
  item!: string;
  /** Its new price, in euros. */
  price!: number;
}
