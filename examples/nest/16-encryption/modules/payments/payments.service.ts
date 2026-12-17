/** The payments, and what the decryptor counted. */
import type { Decryptor } from "@bunnery/encryption/server";
import type { Payment, Receipt } from "./payments.dto";
import { InjectDecryptor } from "@bunnery/nest/encryption";
import { Injectable, NotFoundException } from "@nestjs/common";

@Injectable()
export class PaymentsService {
  /** The receipts, by id. */
  private readonly receipts = new Map<string, Receipt>();

  constructor(
    /** The module's decryptor: the one that `@Encrypted()` opens requests with. */
    @InjectDecryptor() private readonly decryptor: Decryptor,
  ) {}

  /** Takes a payment. It gets the plain card. */
  pay({ card }: Payment): Receipt {
    const id = String(this.receipts.size + 1);
    const receipt = { id, last4: card.slice(-4) };
    this.receipts.set(id, receipt);
    return receipt;
  }

  /** One receipt. */
  find(id: string): Receipt {
    const receipt = this.receipts.get(id);
    if (receipt === undefined) throw new NotFoundException("No such payment");
    return receipt;
  }

  /** Opens one value that the page encrypted by itself, for a route without `@Encrypted()`. */
  async open(card: string): Promise<string> {
    return String(await this.decryptor.decrypt(card, { purpose: "card" }));
  }

  /** How many messages were opened since the app started. */
  opened(): number {
    return this.decryptor
      .stats()
      .reduce((total, { opened }) => total + opened, 0);
  }
}
