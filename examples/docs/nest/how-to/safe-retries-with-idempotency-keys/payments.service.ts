import { Injectable } from "@nestjs/common";

/** Charges a card: here, counts the charges. */
@Injectable()
export class PaymentsService {
  private charges = 0;

  charge(amount: number) {
    this.charges += 1;
    return { charge: this.charges, amount };
  }
}
