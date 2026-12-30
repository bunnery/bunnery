/**
 * `@bunnery/contract`: the transport-agnostic contract core,
 * extracted from @bunnery/common so a browser client can use the
 * server's own guards without @bunnery/common's dependencies. @bunnery/common depends
 * on it and re-exports this entry, unchanged, as
 * `@bunnery/common/contract`.
 *
 * Nothing under `lib/` imports a Bun or Node API or another package: the
 * Standard Schema types are vendored (`standardSchema.ts`) and the logger is
 * a minimal interface (`logger.ts`). `__tests__/browserSafety.test.ts` checks
 * a browser bundle of this entry, and `__tests__/packaging.test.ts` that the
 * package has no dependency.
 *
 * Only the entry's public names are exported here: the contract helpers,
 * the types a transport author needs to name, and the logger and Standard Schema types an option or a
 * schema is written in, and `ConfigError` (moved from @bunnery/common for a
 * browser entry to throw, bunnery/bunnery#966; @bunnery/common re-exports the
 * same class). The remaining helpers stay internal, reachable only
 * by deep import (`@bunnery/contract/lib/<module>`).
 */
export {
  type ContractDescription,
  type ContractEntry,
  describeContract,
  mergeContracts,
} from "./describe";
export {
  ContractError,
  createReceiver,
  createSender,
  type Guard,
} from "./guard";
export { ConfigError } from "./errors";
export { readError } from "./readError";
export {
  type JsonObject,
  type JsonPrimitive,
  type JsonReviver,
  type JsonValue,
  parseJson,
} from "./json";
export { validateStandard } from "./issues";
export {
  type AnyContract,
  type Carries,
  CONTRACT,
  type Contract,
  type ContractDef,
  type ContractEncoding,
  type ContractKind,
  type ContractMeta,
  type ContractWire,
  type GuardOptions,
  type IssueContext,
  type MediaMap,
  type Policy,
  type Received,
  type Sent,
  type Side,
  type SideSpec,
  type StandardOutcome,
  type Transport,
  type TransportSpec,
  type ValidationIssue,
  type WireInput,
} from "./model";
export { documented, recordOf } from "./schemas";
export {
  channelContract,
  channelErrorFrame,
  type ChannelContract,
  type ChannelErrorCode,
  type ChannelErrorFrame,
  type ChannelMessage,
  type ChannelMessages,
  type ChannelMeta,
  type ChannelRequestSchemas,
  type ChannelSpec,
  wsTransport,
} from "./channel";
export {
  attachContract,
  defineTransport,
  forwardContract,
  getContract,
} from "./transport";
export type {
  ContractLogEvent,
  ContractLogger,
  ContractLoggerLike,
  ContractLogSink,
} from "./logger";
export type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
  StandardTypedV1,
} from "./standardSchema";
