import type { ContractLogSink, StandardJSONSchemaV1 } from "@bunnery/contract";
import {
  ContractError,
  createReceiver,
  describeContract,
  mergeContracts,
} from "@bunnery/contract";
import { bakeryOnly, resize, shared } from "./contracts";

// Outermost first: the queue, then the handler.
const merged = mergeContracts([
  { contract: shared, origin: "queue" },
  { contract: resize, origin: "resize handler" },
]);

// 1. One row for each part, with the layer it came from.
const { entries } = describeContract(merged);
for (const row of entries) {
  console.log(`${row.side} ${row.part}: ${row.origin}`);
}

// 2. The merged contract checks like any other.
const receive = createReceiver(merged, "inbound");
const message = { headers: {}, data: { width: 300 } };
const answer = await receive(message);
if (answer instanceof ContractError) {
  console.log("refused:", answer.issues[0]?.path);
}

// 3. Each schema as JSON Schema, when its library has it.
type Converter = Partial<StandardJSONSchemaV1.Props>;
const target = "draft-2020-12";
for (const row of entries) {
  const props = row.schema?.["~standard"] as Converter;
  const json = props.jsonSchema?.input({ target });
  console.log(row.part, JSON.stringify(json?.properties));
}

// 4. An inner layer that checks an inbound part again.
const logger: ContractLogSink = (event) =>
  console.log(`${event.level}: ${event.message}`);
mergeContracts(
  [
    { contract: shared, origin: "queue" },
    { contract: bakeryOnly, origin: "bakery" },
  ],
  { logger },
);
