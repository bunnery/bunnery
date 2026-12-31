import { z } from "zod";

/** A payment to take: who pays, and how much in cents. */
export const PaymentSchema = z.object({
  customer: z.string().min(1),
  cents: z.number().int().positive(),
});
export type Payment = z.output<typeof PaymentSchema>;

/** What a payment job answers with. */
export const ReceiptSchema = z.object({
  customer: z.string(),
  paid: z.number(),
});
export type Receipt = z.output<typeof ReceiptSchema>;

/** A report to build, for one month. */
export const ReportSchema = z.object({ month: z.string().min(1) });
export type Report = z.output<typeof ReportSchema>;
