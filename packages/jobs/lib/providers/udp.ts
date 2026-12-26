import type { ComputeProvider, StandardSchemaV1 } from "../provider/index";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "../provider/index";
import { udpFacet } from "./udp/facet";
import { datagramOptionsProblem, parseUdpUrl, UDP_LIMITS } from "./udp/socket";

/**
 * `udpExecute`, experimental: an execute provider that reaches a remote
 * executor over UDP, one sealed binary frame per datagram, made reliable by
 * the session (acknowledgements, retransmission, a window, fragments).
 * Built on the public plugin API alone, like any third-party provider. A
 * remote worker given a `udp:` URL uses the same transport.
 */

/** What `udpExecute` takes. */
export interface UdpExecuteConfig {
  /**
   * Where the executor listens: `udp://exec.internal:7443`. A port left out
   * is 7443. No credentials, path, query or fragment. Every frame after the
   * handshake is sealed with AES-256-GCM, loopback included.
   */
  url: string;
  /**
   * The largest datagram it sends, header and tag included, from 1,200 to
   * 1,452. Default 1,200, which crosses any path that carries IPv6; there
   * is no path-MTU discovery.
   */
  maxDatagramBytes?: number;
  /**
   * The largest message, once its fragments are joined, from 1 KiB to
   * 256 KiB. Default 64 KiB (`65_536`): a larger job's data is refused
   * before it is sent.
   */
  maxMessageBytes?: number;
  /** The most fragments in flight before an acknowledgement, from 1 to 256. Default 32. */
  window?: number;
}

/** One validation issue. */
function issue(
  message: string,
  path: string[] = [],
): StandardSchemaV1.FailureResult {
  return { issues: [{ message, path }] };
}

/** The keys `udpExecute` takes. */
const KEYS = ["url", "maxDatagramBytes", "maxMessageBytes", "window"];

/** Checks the config, as a Standard Schema. */
function validate(input: unknown): StandardSchemaV1.Result<UdpExecuteConfig> {
  if (typeof input !== "object" || input === null) {
    return issue(
      'udpExecute needs { url }, e.g. { url: "udp://exec.internal:7443" }',
    );
  }
  const config = input as Partial<UdpExecuteConfig> & Record<string, unknown>;
  for (const key of Object.keys(config)) {
    if (!KEYS.includes(key) && config[key] !== undefined) {
      return issue(
        `udpExecute does not take ${key}: it takes ${KEYS.join(", ")}`,
        [key],
      );
    }
  }
  if (typeof config.url !== "string" || config.url.length === 0) {
    return issue(
      'url is required: the remote executor\'s address, e.g. "udp://exec.internal:7443"',
      ["url"],
    );
  }
  const parsed = parseUdpUrl(config.url);
  if (!parsed.ok) {
    return issue(`url ${parsed.reason}`, ["url"]);
  }
  const problem = datagramOptionsProblem(config);
  if (problem !== undefined) {
    return issue(problem, [problem.split(" ")[0]!]);
  }
  return {
    value: {
      url: config.url,
      ...(config.maxDatagramBytes === undefined
        ? {}
        : { maxDatagramBytes: config.maxDatagramBytes }),
      ...(config.maxMessageBytes === undefined
        ? {}
        : { maxMessageBytes: config.maxMessageBytes }),
      ...(config.window === undefined ? {} : { window: config.window }),
    },
  };
}

/**
 * An execute provider that reaches a remote executor over UDP,
 * experimental: the worker sends job attempts and the executor answers with
 * progress, logs and outcomes in datagrams, which the session acknowledges,
 * retransmits, orders and joins. The binding is `udp`; the executor is
 * served with `serveUdp()` from `@bunnery/jobs/remote/serve`.
 *
 * Experimental: tested on loopback only; its secure channel is this
 * package's own and wants review; no path-MTU discovery; no forward
 * secrecy. A target on it needs `heartbeat.keepaliveMs` of at most 25 s,
 * since NATs forget a UDP flow after about 30 s.
 *
 * Exported by `@bunnery/jobs/providers/udp`:
 * ```ts
 * const worker = jobs.remoteWorker("media", {
 *   provider: udpExecute({ url: "udp://media.internal:7443" }),
 *   secret: process.env.MEDIA_EXECUTOR_SECRET!,
 * });
 * ```
 * It does what a plain `{ url: "udp://…", secret }` endpoint does, and is
 * listed by the management API's `GET /providers` like any configured
 * provider.
 * @throws {ConfigError} for a config it refuses: a URL that is not `udp:`,
 *   one with credentials or a path, or a datagram option out of its range.
 */
export const udpExecute: ComputeProvider<
  UdpExecuteConfig,
  UdpExecuteConfig,
  false,
  true
> = defineComputeProvider<UdpExecuteConfig, UdpExecuteConfig>({
  name: "@bunnery/jobs:udp",
  version: "0.1.0",
  kind: "udp",
  displayName: "UDP (experimental)",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    execute: COMPUTE_PROVIDER_API.execute,
  },
  config: toStandardSchema<UdpExecuteConfig, UdpExecuteConfig>(validate, {
    vendor: "bun-jobs",
  }),
  describe: (config): Record<string, string> => {
    const parsed = parseUdpUrl(config.url);
    return parsed.ok
      ? {
          endpoint: parsed.endpoint.label,
          sealed: "yes",
          experimental: "yes",
          maxDatagramBytes: String(
            config.maxDatagramBytes ?? UDP_LIMITS.maxDatagramBytes,
          ),
        }
      : {};
  },
  execute: (config) => {
    const parsed = parseUdpUrl(config.url);
    if (!parsed.ok) {
      throw new TypeError(`udpExecute: url ${parsed.reason}`);
    }
    return udpFacet({
      endpoint: parsed.endpoint,
      url: config.url,
      ...(config.maxDatagramBytes === undefined
        ? {}
        : { maxDatagramBytes: config.maxDatagramBytes }),
      ...(config.maxMessageBytes === undefined
        ? {}
        : { maxMessageBytes: config.maxMessageBytes }),
      ...(config.window === undefined ? {} : { window: config.window }),
    });
  },
});
