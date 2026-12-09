/** Typed objects of the program's own, and one parsed object cast to the same type. */
export interface Order {
  id: number;
  customer: string;
  total: number;
  note: string;
}
export const OWN: Order[] = [];
for (let k = 0; k < 7; k++)
  OWN.push({ id: k, customer: `c${k}`, total: k * 3, note: "" });
export const TEXT = '{"note":"parsed","total":99,"customer":"json","id":42}';
/** The hot reader every order goes through. */
export function handle(o: Order, i: number): number {
  return o.id + o.customer.length + o.total + o.note.length + i;
}
