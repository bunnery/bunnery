/**
 * Reads a {@link DriverConfig} back from JSON: how a spawned child (a runner,
 * a racer, a fixture worker) receives the driver its parent describes. Every
 * variant is checked field by field, nested options included, so a config of
 * the wrong shape is refused with a `TypeError` naming the field rather than
 * reaching a driver's constructor.
 */
import type { JsonValue } from "@bunnery/common/contract";
import type { ConnectionOptions } from "../shared/connection";
import type { DriverConfig } from "./driver";
import type { MetricsOptions } from "./metrics";
import type { SchemaSyncOptions } from "./schemaSync";
import type { FieldCheck, Shape } from "./records";
import {
  ABSENT,
  BOOLEAN,
  hasShape,
  isJsonObject,
  NUMBER,
  OBJECT,
  oneOf,
  STRING,
} from "./records";

/** One variant of {@link DriverConfig}, by its `type`. */
type ConfigOf<TType extends DriverConfig["type"]> = Extract<
  DriverConfig,
  { type: TType }
>;

/** A field that may be absent, or else must pass `check`. */
function optional<T>(shape: Shape<T>): FieldCheck {
  return (field) => field === undefined || hasShape<T>(field, shape);
}

const METRICS_SHAPE: Shape<MetricsOptions> = {
  resolution: oneOf(["minute", "second"], true),
  secondRetentionMs: NUMBER | ABSENT,
  workers: BOOLEAN | ABSENT,
  runners: BOOLEAN | ABSENT,
  durations: BOOLEAN | ABSENT,
};

const HOST_SHAPE: Shape<{ host: string; port?: number }> = {
  host: STRING,
  port: NUMBER | ABSENT,
};

const CONNECTION_SHAPE: Shape<ConnectionOptions> = {
  host: STRING | ABSENT,
  port: NUMBER | ABSENT,
  user: STRING | ABSENT,
  password: STRING | ABSENT,
  database: STRING | NUMBER | ABSENT,
  tls: BOOLEAN | ABSENT,
  params: (field) =>
    field === undefined ||
    (isJsonObject(field) &&
      Object.values(field).every(
        (value) =>
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean",
      )),
  hosts: (field) =>
    field === undefined ||
    (Array.isArray(field) &&
      field.every((host) => hasShape<{ host: string }>(host, HOST_SHAPE))),
  allowPublicKeyRetrieval: BOOLEAN | ABSENT,
};

const SYNC_SHAPE: Shape<SchemaSyncOptions> = {
  add: BOOLEAN | ABSENT,
  indexes: BOOLEAN | ABSENT,
  alterColumns: BOOLEAN | ABSENT,
  dryRun: BOOLEAN | ABSENT,
  quoteIdentifiers: BOOLEAN | ABSENT,
};

/** `syncSchema`: absent, a boolean, or the sync's options. */
const syncSchema: FieldCheck = (field) =>
  field === undefined ||
  typeof field === "boolean" ||
  hasShape<SchemaSyncOptions>(field, SYNC_SHAPE);

const SQL_TABLES_SHAPE: Shape<NonNullable<ConfigOf<"sql">["tables"]>> = {
  jobs: STRING | ABSENT,
  locks: STRING | ABSENT,
  kv: STRING | ABSENT,
  events: STRING | ABSENT,
  logs: STRING | ABSENT,
  run_logs: STRING | ABSENT,
  workers: STRING | ABSENT,
  metrics: STRING | ABSENT,
  queue_metrics: STRING | ABSENT,
  worker_metrics: STRING | ABSENT,
  runner_metrics: STRING | ABSENT,
};

const MONGO_COLLECTIONS_SHAPE: Shape<
  NonNullable<ConfigOf<"mongodb">["collections"]>
> = {
  jobs: STRING | ABSENT,
  locks: STRING | ABSENT,
  kv: STRING | ABSENT,
  events: STRING | ABSENT,
  jobLogs: STRING | ABSENT,
  runLogs: STRING | ABSENT,
  metrics: STRING | ABSENT,
};

const metrics = optional<MetricsOptions>(METRICS_SHAPE);
const connection = optional<ConnectionOptions>(CONNECTION_SHAPE);

const MEMORY_SHAPE: Shape<ConfigOf<"memory">> = {
  type: oneOf(["memory"]),
  metrics,
};

const FILE_SHAPE: Shape<ConfigOf<"file">> = {
  type: oneOf(["file"]),
  metrics,
  root: STRING,
  pollInterval: NUMBER | ABSENT,
  eventRetentionMs: NUMBER | ABSENT,
};

const REDIS_SHAPE: Shape<ConfigOf<"redis">> = {
  type: oneOf(["redis"]),
  metrics,
  url: STRING | ABSENT,
  connection,
  cluster: BOOLEAN | ABSENT,
  keyPrefix: STRING | ABSENT,
  maxBlockSeconds: NUMBER | ABSENT,
  firstConnectTimeout: NUMBER | ABSENT,
  connectionTimeout: NUMBER | ABSENT,
  maxRetries: NUMBER | ABSENT,
  autoReconnect: BOOLEAN | ABSENT,
};

const SQL_SHAPE: Shape<ConfigOf<"sql">> = {
  type: oneOf(["sql"]),
  metrics,
  url: STRING | ABSENT,
  connection,
  adapter: oneOf(["postgres", "mysql", "mariadb", "sqlite"], true),
  tablePrefix: STRING | ABSENT,
  schema: STRING | ABSENT,
  tables: optional(SQL_TABLES_SHAPE),
  notify: BOOLEAN | ABSENT,
  syncSchema,
  pollInterval: NUMBER | ABSENT,
  eventRetentionMs: NUMBER | ABSENT,
};

const MONGO_SHAPE: Shape<ConfigOf<"mongodb">> = {
  type: oneOf(["mongodb"]),
  metrics,
  url: STRING | ABSENT,
  connection,
  database: STRING | ABSENT,
  collectionPrefix: STRING | ABSENT,
  collections: optional(MONGO_COLLECTIONS_SHAPE),
  clientOptions: OBJECT | ABSENT,
  pollInterval: NUMBER | ABSENT,
  eventRetentionMs: NUMBER | ABSENT,
  syncSchema,
};

/**
 * A driver config read from JSON, or a `TypeError` naming `at`: the variant
 * its `type` names, with every field of that variant checked.
 */
export function readDriverConfig(
  value: JsonValue,
  at = "the driver config",
): DriverConfig {
  if (!isJsonObject(value)) {
    throw new TypeError(`${at} is not an object`);
  }
  const { type } = value;
  const invalid = (name: DriverConfig["type"]): TypeError =>
    new TypeError(`${at} is not a valid ${name} driver config`);
  switch (type) {
    case "memory":
      if (hasShape<ConfigOf<"memory">>(value, MEMORY_SHAPE)) return value;
      throw invalid("memory");
    case "file":
      if (hasShape<ConfigOf<"file">>(value, FILE_SHAPE)) return value;
      throw invalid("file");
    case "redis":
      if (hasShape<ConfigOf<"redis">>(value, REDIS_SHAPE)) return value;
      throw invalid("redis");
    case "sql":
      if (hasShape<ConfigOf<"sql">>(value, SQL_SHAPE)) return value;
      throw invalid("sql");
    case "mongodb":
      if (hasShape<ConfigOf<"mongodb">>(value, MONGO_SHAPE)) return value;
      throw invalid("mongodb");
    default:
      throw new TypeError(
        `${at} names no driver type: expected memory, file, redis, sql or mongodb`,
      );
  }
}
