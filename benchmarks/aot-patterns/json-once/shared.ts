/** JSON request bodies, in the key orders different clients send. */
export interface Item {
  sku: string;
  qty: number;
  price: number;
}
export interface Order {
  id: number;
  customer: string;
  items: Item[];
  note: string;
}
const ITEMS =
  '[{"sku":"A-1","qty":2,"price":2.5},{"qty":1,"price":10,"sku":"B-2"},{"price":4,"sku":"C-3","qty":3}]';
export const BODIES: string[] = [
  `{"id":1,"customer":"ada","items":${ITEMS},"note":"x"}`,
  `{"customer":"bob","id":2,"note":"yy","items":${ITEMS}}`,
  `{"items":${ITEMS},"note":"","id":3,"customer":"cy"}`,
  `{"note":"zzz","items":${ITEMS},"customer":"dee","id":4}`,
  `{"id":5,"note":"w","customer":"eve","items":${ITEMS}}`,
  `{"customer":"fay","items":${ITEMS},"id":6,"note":"vv"}`,
  `{"items":${ITEMS},"id":7,"customer":"gus","note":"u"}`,
  `{"note":"","customer":"hal","id":8,"items":${ITEMS}}`,
];
/** The work a handler does with an order: every field, each item. */
export function summarise(o: Order): number {
  let total = 0;
  for (const item of o.items) total += item.qty * item.price + item.sku.length;
  return total + o.id + o.customer.length + o.note.length;
}
/** Copies a parsed order into objects of the program's own, once. */
export function copy(raw: Order): Order {
  const items: Item[] = [];
  for (const item of raw.items)
    items.push({ sku: item.sku, qty: item.qty, price: item.price });
  return { id: raw.id, customer: raw.customer, items, note: raw.note };
}
