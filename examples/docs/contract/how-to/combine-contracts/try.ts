import type {
  ContractLogSink,
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from "@bunnery/contract";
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

// 2. To check a message, run each layer's guard in order.
// The merged contract describes; it does not enforce.
const layers = [shared, resize];
const guards = layers.map((c) => createReceiver(c, "inbound"));
const message = { headers: {}, data: { width: 300 } };
for (const receive of guards) {
  const answer = await receive(message);
  if (answer instanceof ContractError) {
    console.log("refused:", answer.issues[0]?.path);
    break;
  }
}

// 3. Each schema as JSON Schema, when its library has it.
type Schema = StandardSchemaV1 | null;
type Described = StandardSchemaV1 & StandardJSONSchemaV1;
function describes(schema: Schema): schema is Described {
  const standard = schema?.["~standard"];
  return (
    standard !== undefined &&
    "jsonSchema" in standard &&
    typeof standard.jsonSchema === "object"
  );
}
const target = "draft-2020-12";
for (const row of entries) {
  const json = describes(row.schema)
    ? row.schema["~standard"].jsonSchema.input({ target })
    : undefined;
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
