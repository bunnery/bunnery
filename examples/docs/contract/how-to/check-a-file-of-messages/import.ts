import { ContractError, createReceiver } from "@kingsleyweb/bun-contract";
import { placeOrder } from "./contract";

const receive = createReceiver(placeOrder, "inbound");
const text = await Bun.file("orders.jsonl").text();
const lines = text.split("\n").filter((line) => line.trim());

let accepted = 0;
for (const [index, line] of lines.entries()) {
  const order = await receive(JSON.parse(line));
  if (order instanceof ContractError) {
    const fields = order.issues.map((issue) => issue.path);
    console.log(`Line ${index + 1} refused: ${fields.join(", ")}`);
    continue;
  }
  accepted += 1; // Save order.data here.
}
console.log(`${accepted} of ${lines.length} orders accepted`);
