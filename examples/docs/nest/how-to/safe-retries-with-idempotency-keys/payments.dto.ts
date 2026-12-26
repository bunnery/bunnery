import { SchemaDto } from "@bunnery/nest";
import { z } from "zod";

const payment = z.object({
  amount: z.number().int().positive(),
});

/** A payment, as a caller sends it: an amount in cents. */
export class PaymentDto extends SchemaDto(payment) {}
