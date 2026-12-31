/**
 * `flyMachines`: a Fly Machine per summoned unit, woken from a pool of
 * stopped Machines (the default) or created to destroy itself on exit.
 */
import type {
  ComputeProvider,
  ProviderCallContext,
  ProviderCheck,
  StandardSchemaV1,
  SummonCapabilities,
  SummonFacet,
  SummonRequest,
  UnitStatus,
} from "../../provider/index";
import type { Issue } from "./options";
import process from "node:process";
import { parseJson, toStandardSchema } from "@bunnery/common";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  ProviderError,
} from "../../provider/index";
import { endpointOption, optionalMs, requiredString } from "./options";
import { readFields, readStrings, member, items, text } from "./read";
import type { Fields } from "./read";
import type { JsonValue, LogValue } from "@bunnery/common";

/** The options of {@link flyMachines}. */
export interface FlyMachinesOptions {
  /** The Fly app the Machines belong to, e.g. `"jobs-workers"`. */
  app: string;
  /**
   * The Machines API token (`fly tokens deploy`). Defaults to the
   * `FLY_API_TOKEN` environment variable, read once, when the provider is
   * configured.
   */
  token?: string;
  /**
   * `"wake"` (default): start a stopped Machine of the pool named by
   * `machines`. `"create"`: create a Machine per unit from `config`, which
   * destroys itself when its worker exits.
   */
  mode?: "wake" | "create";
  /** `"wake"` only, and required there: the pool's Machine ids, tried in order. */
  machines?: readonly string[];
  /**
   * `"create"` only, and required there: the Machine config to create each
   * unit with, as the Machines API takes it. `image` and `init.cmd` (the
   * worker's command, which the summon arguments follow) are required;
   * `auto_destroy` is always set.
   */
  config?: {
    /** The image to run, e.g. `"registry.fly.io/jobs-workers:latest"`. */
    image: string;
    /** The init settings; `cmd` is the worker's command line. */
    init: { cmd: readonly string[]; [key: string]: LogValue };
    /** Environment variables; the policy's `env` is added to them. */
    env?: Readonly<Record<string, string>>;
    /** The stop signal and how long, in nanoseconds, before the Machine is killed. */
    stop_config?: { signal?: "SIGTERM" | "SIGINT"; timeout?: number };
    /** Any other Machine config field, passed as given. */
    [key: string]: LogValue;
  };
  /** `"create"` only: the region to create Machines in, e.g. `"ams"`. Defaults to the app's. */
  region?: string;
  /** The Machines API's origin. Defaults to `https://api.machines.dev`. */
  endpoint?: string;
  /** How long a unit may take to register its worker, in ms. Defaults to `60_000`. */
  bootBudget?: number;
}

/** A `flyMachines` config, validated. */
export interface FlyMachinesConfig {
  /** The app. */
  app: string;
  /** The token. */
  token: string;
  /** Where the token came from, for `describe()`. */
  tokenFrom: "option" | "FLY_API_TOKEN";
  /** The mode. */
  mode: "wake" | "create";
  /** The pool, in `"wake"` mode; empty in `"create"`. */
  machines: readonly string[];
  /** The Machine config, in `"create"` mode. */
  machineConfig: Fields | undefined;
  /** The worker's command, in `"create"` mode. */
  cmd: readonly string[];
  /** The region, in `"create"` mode. */
  region: string | undefined;
  /** The API's origin, without a trailing slash. */
  endpoint: string;
  /** The boot budget, in ms. */
  bootBudgetMs: number;
  /** The stop signal and grace the units get. */
  shutdown: { signal: "SIGTERM" | "SIGINT"; graceMs: number };
}

/** A Fly app's name: lowercase letters, digits and dashes. */
const APP = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** A Machine id, e.g. `"148ed193b95389"`. */
const MACHINE_ID = /^[a-z0-9]{1,32}$/;

/** A region's code, e.g. `"ams"`, `"iad"`. */
const REGION = /^[a-z]{3}$/;

/** Fly's default grace after the stop signal, in ms (`kill_timeout`). */
const DEFAULT_GRACE_MS = 5_000;

/** The most `kill_timeout` may be raised to, in ms. */
const MAX_GRACE_MS = 300_000;

/** How long a lease on a pool Machine is held while it is started, in seconds. */
const LEASE_TTL_SECONDS = 30;

/** How long to wait after a `429` that sends no `Retry-After`: the Machines API allows one call per second per action. */
const THROTTLE_WAIT_MS = 1_000;

/** RFC 9110 delay-seconds. */
const DELAY_SECONDS = /^\d+$/;

/** Machine states from which `start` wakes a Machine. */
const STARTABLE = new Set(["stopped", "suspended"]);

/** Machine states that mean a worker is up or coming up. */
const RUNNING = new Set(["created", "starting", "started"]);

/** A Machine's state as a unit's. */
const STATES: Readonly<Record<string, UnitStatus["state"]>> = {
  created: "pending",
  starting: "pending",
  started: "running",
  stopping: "exited",
  stopped: "exited",
  suspending: "exited",
  suspended: "exited",
  destroying: "exited",
  destroyed: "exited",
  failed: "failed",
};

/** Whether `value` is a non-empty array of non-empty strings. */
function isCommand(value: LogValue): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((one) => typeof one === "string" && one !== "")
  );
}

/** Checks `config` for `"create"` mode, recording what is wrong. */
function machineConfigOption(
  value: LogValue,
  issues: Issue[],
): {
  machineConfig: Fields | undefined;
  cmd: readonly string[];
  shutdown: FlyMachinesConfig["shutdown"];
} {
  const shutdown: FlyMachinesConfig["shutdown"] = {
    signal: "SIGINT",
    graceMs: DEFAULT_GRACE_MS,
  };
  const given = Array.isArray(value) ? undefined : readFields(value);
  if (given === undefined) {
    issues.push({
      message:
        'config is required in "create" mode: the Machine config, with image and init.cmd',
      path: ["config"],
    });
    return { machineConfig: undefined, cmd: [], shutdown };
  }
  if (typeof given.image !== "string" || given.image === "") {
    issues.push({
      message: "config.image is required: the image each Machine runs",
      path: ["config", "image"],
    });
  }
  const cmd = readFields(given.init)?.cmd;
  if (!isCommand(cmd)) {
    issues.push({
      message:
        "config.init.cmd is required: the worker's command, which the summon arguments follow",
      path: ["config", "init", "cmd"],
    });
  }
  if (given.env !== undefined) {
    const env = readFields(given.env);
    if (
      env === undefined ||
      Object.values(env).some((one) => typeof one !== "string")
    ) {
      issues.push({
        message: "config.env must map names to strings",
        path: ["config", "env"],
      });
    }
  }
  const stop =
    given.stop_config === undefined ? undefined : readFields(given.stop_config);
  if (stop !== undefined) {
    if (stop.signal !== undefined) {
      if (stop.signal === "SIGTERM" || stop.signal === "SIGINT") {
        shutdown.signal = stop.signal;
      } else {
        issues.push({
          message: 'config.stop_config.signal must be "SIGTERM" or "SIGINT"',
          path: ["config", "stop_config", "signal"],
        });
      }
    }
    if (stop.timeout !== undefined) {
      const ms =
        typeof stop.timeout === "number"
          ? stop.timeout / 1_000_000
          : Number.NaN;
      if (Number.isSafeInteger(ms) && ms >= 0 && ms <= MAX_GRACE_MS) {
        shutdown.graceMs = ms;
      } else {
        issues.push({
          message:
            "config.stop_config.timeout must be whole milliseconds in nanoseconds, up to 300 s",
          path: ["config", "stop_config", "timeout"],
        });
      }
    }
  }
  return {
    machineConfig: given,
    cmd: isCommand(cmd) ? cmd : [],
    shutdown,
  };
}

/** Validates the options into a config, or the issues. */
function validate(
  input: unknown,
): { value: FlyMachinesConfig } | { issues: Issue[] } {
  if (typeof input !== "object" || input === null) {
    return { issues: [{ message: "options are required", path: ["app"] }] };
  }
  const given = readFields(input)!;
  const issues: Issue[] = [];
  const app = requiredString(
    given,
    "app",
    issues,
    APP,
    "an app's name: lowercase letters, digits and -",
  );

  let token = "";
  let tokenFrom: FlyMachinesConfig["tokenFrom"] = "option";
  if (given.token !== undefined) {
    if (typeof given.token === "string" && given.token !== "") {
      token = given.token;
    } else {
      issues.push({
        message: "token must be a non-empty string",
        path: ["token"],
      });
    }
  } else {
    const fromEnv = process.env.FLY_API_TOKEN;
    if (fromEnv === undefined || fromEnv === "") {
      issues.push({
        message: "token is required: pass it, or set FLY_API_TOKEN",
        path: ["token"],
      });
    } else {
      token = fromEnv;
      tokenFrom = "FLY_API_TOKEN";
    }
  }

  let mode: FlyMachinesConfig["mode"] = "wake";
  if (given.mode !== undefined) {
    if (given.mode === "wake" || given.mode === "create") {
      mode = given.mode;
    } else {
      issues.push({
        message: 'mode must be "wake" or "create"',
        path: ["mode"],
      });
    }
  }

  let machines: readonly string[] = [];
  let machineConfig: Fields | undefined;
  let cmd: readonly string[] = [];
  let shutdown: FlyMachinesConfig["shutdown"] = {
    signal: "SIGINT",
    graceMs: DEFAULT_GRACE_MS,
  };
  let region: string | undefined;
  if (mode === "wake") {
    const value = readStrings(given.machines);
    if (
      value !== undefined &&
      value.length > 0 &&
      value.every((one) => MACHINE_ID.test(one)) &&
      new Set(value).size === value.length
    ) {
      machines = value;
    } else {
      issues.push({
        message:
          'machines is required in "wake" mode: the pool\'s Machine ids, each once',
        path: ["machines"],
      });
    }
    for (const name of ["config", "region"] as const) {
      if (given[name] !== undefined) {
        issues.push({
          message: `${name} applies to "create" mode only`,
          path: [name],
        });
      }
    }
  } else {
    if (given.machines !== undefined) {
      issues.push({
        message: 'machines applies to "wake" mode only',
        path: ["machines"],
      });
    }
    ({ machineConfig, cmd, shutdown } = machineConfigOption(
      given.config,
      issues,
    ));
    if (given.region !== undefined) {
      if (typeof given.region === "string" && REGION.test(given.region)) {
        region = given.region;
      } else {
        issues.push({
          message: 'region must be a Fly region\'s code, e.g. "ams"',
          path: ["region"],
        });
      }
    }
  }

  const bootBudgetMs = optionalMs(
    given,
    "bootBudget",
    60_000,
    1_000,
    600_000,
    issues,
  );
  const endpoint = endpointOption(given, "https://api.machines.dev", issues);
  if (issues.length > 0) return { issues };
  return {
    value: {
      app,
      token,
      tokenFrom,
      mode,
      machines,
      machineConfig,
      cmd,
      region,
      endpoint,
      bootBudgetMs,
      shutdown,
    },
  };
}

/** The config schema `flyMachines` declares. */
const flyMachinesSchema: StandardSchemaV1<
  FlyMachinesOptions,
  FlyMachinesConfig
> = toStandardSchema<FlyMachinesOptions, FlyMachinesConfig>(validate, {
  vendor: "bun-jobs",
});

/** One answer from the Machines API, its body parsed when it is JSON. */
interface FlyAnswer {
  /** The response. */
  response: Response;
  /** Its JSON body, or `undefined`. */
  body: JsonValue | undefined;
}

/**
 * One Machines API call through `ctx.fetch` and `ctx.signal`. A network
 * failure is `transient`; an abort, the controller's own timeout, goes
 * through as it is.
 */
async function flyCall(
  config: FlyMachinesConfig,
  ctx: ProviderCallContext,
  method: string,
  path: string,
  options: {
    /** The JSON body. */
    body?: LogValue;
    /** A lease's nonce, for a call on a leased Machine. */
    nonce?: string;
  } = {},
): Promise<FlyAnswer> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.token}`,
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.nonce !== undefined) {
    headers["fly-machine-lease-nonce"] = options.nonce;
  }
  let response: Response;
  try {
    response = await ctx.fetch(
      new Request(`${config.endpoint}/v1/apps/${config.app}${path}`, {
        method,
        headers,
        ...(options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
        signal: ctx.signal,
      }),
    );
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new ProviderError("Fly did not answer", "transient", {
      cause: error,
    });
  }
  const answerText = await response.text();
  let body: JsonValue | undefined;
  try {
    body = answerText === "" ? undefined : parseJson(answerText);
  } catch {
    body = undefined;
  }
  return { response, body };
}

/**
 * Whether an answer says Fly has no room for the Machine: its error names
 * insufficient resources or capacity. Fly does not document this answer's
 * status, so it is read from the text.
 */
function noCapacity({ response, body }: FlyAnswer): boolean {
  if (response.ok) return false;
  const error = text(member(body, "error"));
  return error !== undefined && /insufficient|capacity/i.test(error);
}

/**
 * The `ProviderError` for an answer that was not OK. The message says the
 * status only: Fly's error text can quote the Machine's config.
 */
function flyError({ response }: FlyAnswer): ProviderError {
  const status = response.status;
  const kind =
    status === 429
      ? "throttled"
      : status === 401 || status === 403
        ? "auth"
        : status === 402
          ? "quota"
          : status === 400 || status === 404 || status === 422
            ? "misconfigured"
            : status === 409 || status === 412
              ? "conflict"
              : "transient";
  const header = response.headers.get("retry-after")?.trim() ?? "";
  const retryAfterMs = DELAY_SECONDS.test(header)
    ? Number(header) * 1_000
    : kind === "throttled"
      ? THROTTLE_WAIT_MS
      : undefined;
  return new ProviderError(`Fly answered ${status}`, kind, {
    status,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  });
}

/** What the Machines API answers for a Machine, as far as it is read. */
interface MachineAnswer {
  /** Its id. */
  id?: string;
  /** Its state: `stopped`, `started`, … */
  state?: string;
  /** Its config's `services`, when it lists them. */
  services?: JsonValue[];
}

/** Reads a Machine from an answer: its id, state and services, each when it is the right type. */
function readMachine(value: JsonValue | undefined): MachineAnswer {
  const id = text(member(value, "id"));
  const state = text(member(value, "state"));
  const services = member(member(value, "config"), "services");
  return {
    ...(id === undefined ? {} : { id }),
    ...(state === undefined ? {} : { state }),
    ...(Array.isArray(services) ? { services } : {}),
  };
}

/** The app's Machines, by id. */
async function listMachines(
  config: FlyMachinesConfig,
  ctx: ProviderCallContext,
): Promise<Map<string, MachineAnswer>> {
  const answer = await flyCall(config, ctx, "GET", "/machines");
  if (!answer.response.ok) throw flyError(answer);
  const list = items(answer.body).map(readMachine);
  return new Map(
    list
      .filter((one) => typeof one.id === "string")
      .map((one) => [one.id!, one]),
  );
}

/** The units' states, from one listing of the app's Machines. */
async function statusOf(
  config: FlyMachinesConfig,
  handles: readonly string[],
  ctx: ProviderCallContext,
): Promise<readonly UnitStatus[]> {
  const machines = await listMachines(config, ctx);
  return handles.map((handle): UnitStatus => {
    const state = machines.get(handle)?.state;
    return { handle, state: STATES[state ?? ""] ?? "unknown" };
  });
}

/** Refuses a policy env a pool Machine cannot be given. */
function refuseEnv(request: Pick<SummonRequest, "env">): void {
  if (Object.keys(request.env).length > 0) {
    throw new ProviderError(
      "a pool Machine's environment is fixed when it is created: set the policy's env on the Machines instead",
      "misconfigured",
    );
  }
}

/**
 * Starts one stopped Machine of the pool, under a lease so that two
 * controllers never start the same one. `undefined` when none could be.
 */
async function wakeOne(
  config: FlyMachinesConfig,
  ctx: ProviderCallContext,
  candidates: readonly string[],
  attempt: string,
): Promise<string | undefined> {
  for (const id of candidates) {
    const lease = await flyCall(config, ctx, "POST", `/machines/${id}/lease`, {
      body: {
        ttl: LEASE_TTL_SECONDS,
        description: `@bunnery/jobs summon ${attempt}`,
      },
    });
    // Leased by another caller, or rate limited on this Machine: try the next.
    if (lease.response.status === 409 || lease.response.status === 429) {
      continue;
    }
    if (!lease.response.ok) throw flyError(lease);
    const nonce = text(member(member(lease.body, "data"), "nonce"));
    if (nonce === undefined) {
      throw new ProviderError(
        "Fly answered a lease without a nonce",
        "transient",
      );
    }
    try {
      // Read again under the lease: another caller may have started it
      // between the listing and the lease.
      const now = await flyCall(config, ctx, "GET", `/machines/${id}`, {
        nonce,
      });
      if (!now.response.ok) throw flyError(now);
      if (!STARTABLE.has(readMachine(now.body).state ?? "")) {
        continue;
      }
      const started = await flyCall(
        config,
        ctx,
        "POST",
        `/machines/${id}/start`,
        { nonce },
      );
      if (started.response.ok) return id;
      if (started.response.status === 429 || noCapacity(started)) continue;
      throw flyError(started);
    } finally {
      if (!ctx.signal.aborted) {
        // Best effort: an unreleased lease lapses after its ttl.
        await flyCall(config, ctx, "DELETE", `/machines/${id}/lease`, {
          nonce,
        }).catch(() => {});
      }
    }
  }
  return undefined;
}

/** The isolation every Fly Machine has: a Firecracker microVM. */
const ISOLATION: SummonCapabilities["isolation"] = {
  boundary: "microvm",
  perJob: false,
  egress: "open",
};

/** The summon facet of a `"wake"` config. */
function wakeFacet(config: FlyMachinesConfig): SummonFacet {
  const capabilities: SummonCapabilities = {
    style: "wake",
    // The pool bounds the units, and the lease makes a Machine one caller's;
    // the controller's in-flight marker guards the attempt.
    dedupe: { kind: "none" },
    // A pool Machine's command and env were fixed when it was created.
    passes: "none",
    bootBudgetMs: config.bootBudgetMs,
    shutdown: {
      signal: config.shutdown.signal,
      graceMs: config.shutdown.graceMs,
      graceMaxMs: MAX_GRACE_MS,
    },
    maxLifetimeMs: null,
    enforcesLifetime: false,
    maxCountPerCall: 1,
    poolSize: config.machines.length,
    isolation: ISOLATION,
  };
  return {
    capabilities,
    preflight: (request) => {
      refuseEnv(request);
    },
    async summon(request, ctx) {
      refuseEnv(request);
      const machines = await listMachines(config, ctx);
      const state = (id: string): string => machines.get(id)?.state ?? "";
      const candidates = config.machines.filter((id) =>
        STARTABLE.has(state(id)),
      );
      const woken = await wakeOne(config, ctx, candidates, request.id);
      if (woken !== undefined) return { status: "started", handles: [woken] };
      const running = config.machines.filter((id) => RUNNING.has(state(id)));
      if (running.length > 0) {
        return { status: "already-running", handles: running };
      }
      return {
        status: "unavailable",
        reason: "no stopped Machine in the pool to start",
      };
    },
    status: async (handles, ctx) => await statusOf(config, handles, ctx),
  };
}

/** The summon facet of a `"create"` config. */
function createFacet(config: FlyMachinesConfig): SummonFacet {
  const capabilities: SummonCapabilities = {
    style: "launch",
    // A create takes no idempotency key: the controller's in-flight marker
    // is the only guard.
    dedupe: { kind: "none" },
    passes: "argv",
    bootBudgetMs: config.bootBudgetMs,
    shutdown: {
      signal: config.shutdown.signal,
      graceMs: config.shutdown.graceMs,
      graceMaxMs: MAX_GRACE_MS,
    },
    maxLifetimeMs: null,
    enforcesLifetime: false,
    maxCountPerCall: 1,
    isolation: ISOLATION,
  };
  const given = config.machineConfig ?? {};
  const init = readFields(given.init) ?? {};
  const env = readFields(given.env) ?? {};
  return {
    capabilities,
    async summon(request, ctx) {
      const created = await flyCall(config, ctx, "POST", "/machines", {
        body: {
          config: {
            ...given,
            init: { ...init, cmd: [...config.cmd, ...request.argv] },
            env: { ...env, ...request.env },
            auto_destroy: true,
          },
          ...(config.region === undefined ? {} : { region: config.region }),
        },
      });
      if (created.response.ok) {
        const id = readMachine(created.body).id;
        return {
          status: "started",
          handles: typeof id === "string" ? [id] : [],
        };
      }
      if (noCapacity(created)) {
        return {
          status: "unavailable",
          reason: "Fly has no room for the Machine",
        };
      }
      throw flyError(created);
    },
    status: async (handles, ctx) => await statusOf(config, handles, ctx),
    cancel: async (handles, ctx) => {
      for (const id of handles) {
        // A stopped auto_destroy Machine destroys itself.
        const stopped = await flyCall(
          config,
          ctx,
          "POST",
          `/machines/${id}/stop`,
        );
        if (!stopped.response.ok && stopped.response.status !== 404) {
          throw flyError(stopped);
        }
      }
    },
  };
}

/** The checks `validate()` makes against the Machines API. */
async function flyValidate(
  config: FlyMachinesConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  const app = await flyCall(config, ctx, "GET", "");
  if (!app.response.ok) {
    const status = app.response.status;
    return [
      {
        id: "token",
        status: "fail",
        detail:
          status === 401 || status === 403
            ? "Fly refused the token"
            : status === 404
              ? `the app \`${config.app}\` was not found`
              : `Fly answered ${status}`,
      },
    ];
  }
  const checks: ProviderCheck[] = [{ id: "token", status: "pass" }];
  if (config.mode === "create") return checks;

  const machines = await listMachines(config, ctx);
  const missing = config.machines.filter((id) => {
    const state = machines.get(id)?.state;
    return (
      state === undefined || state === "destroyed" || state === "destroying"
    );
  });
  checks.push(
    missing.length === 0
      ? { id: "machines", status: "pass" }
      : {
          id: "machines",
          status: "fail",
          detail: `${missing.length} of the pool's ${config.machines.length} Machines are not in \`${config.app}\`: ${missing.join(", ")}`,
        },
  );
  const served = config.machines.filter(
    (id) => (machines.get(id)?.services?.length ?? 0) > 0,
  );
  checks.push(
    served.length === 0
      ? { id: "services", status: "pass" }
      : {
          id: "services",
          status: "warn",
          detail: `${served.join(", ")} ${served.length === 1 ? "has" : "have"} services: Fly Proxy may stop a Machine with services under its worker; a worker Machine needs none`,
        },
  );
  return checks;
}

/**
 * A summoner on Fly Machines, through the Machines REST API.
 *
 * - **`"wake"` (default)** starts a stopped Machine of a pool you created
 *   beforehand (`machines`), under a lease, so two controllers never start
 *   the same one. The pool's size bounds the units. A pool Machine's command
 *   and environment were fixed when it was created, so it gets no summon
 *   arguments (`passes: "none"`): its worker runs as an ordinary
 *   `runSummoned` worker, and a policy's `env` is refused.
 * - **`"create"`** creates a Machine per unit from `config`, with the
 *   summon arguments after `config.init.cmd` and `auto_destroy` set, so it
 *   is destroyed when the worker exits. It can serve a shared unit.
 * - **Fly stops a Machine with SIGINT and kills it 5 s later** by default:
 *   raise `kill_timeout` (up to 300 s) and set `runSummoned`'s `grace` to
 *   match.
 * - **Isolation is `"microvm"`**: each Machine is a Firecracker microVM. Not
 *   per job (its worker runs many jobs), and egress is "open".
 */
export const flyMachines: ComputeProvider<
  FlyMachinesOptions,
  FlyMachinesConfig,
  true
> = defineComputeProvider<FlyMachinesConfig, FlyMachinesOptions>({
  name: "@bunnery/jobs:fly",
  version: "0.1.0",
  kind: "fly",
  displayName: "Fly Machines",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#fly-machines-flymachines",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: flyMachinesSchema,
  secrets: ["token"],
  describe: (config) => ({
    app: config.app,
    mode: config.mode,
    ...(config.mode === "wake"
      ? { machines: String(config.machines.length) }
      : { region: config.region ?? "the app's" }),
    apiAccess: config.tokenFrom,
  }),
  validate: flyValidate,
  summon: (config) =>
    config.mode === "wake" ? wakeFacet(config) : createFacet(config),
});
