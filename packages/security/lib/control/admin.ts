/**
 * `secureAdmin`: the admin listener, a
 * second `Bun.serve` for the management API and UI, bound to loopback or
 * an internal interface. A public bind is refused unless asked for, with
 * client certificates or a trusted proxy in front.
 */
import type {
  BunRequest,
  BunRouter,
  LoggerLike,
  TrustProxyOption,
} from "@bunnery/common";
import { BunHttpAdapter, ConfigError } from "@bunnery/common";
import type { Security } from "../engine/security";
import { installSecurity } from "../http/install";
import { cidrContains, parseAddress, parseCidr } from "../ip/address";
import { INTERNAL_RANGES } from "../policy/internal";

/** Something mounted on the admin listener: the API, the UI. */
export interface AdminMount {
  /** Where it is mounted. */
  readonly basePath: string;
  /** Its router. */
  readonly router: BunRouter;
  /** The management API's live hub, whose WebSocket channel is attached to the listener after the mount. */
  readonly live?: {
    /** Adds the channel to the adapter. */
    readonly attach: (adapter: BunHttpAdapter) => void;
  };
}

/** Options for {@link secureAdmin}. */
export interface SecureAdminOptions {
  /** The interface to bind: loopback or an internal address. Default `127.0.0.1`. */
  readonly hostname?: string;
  /** The port; `0` for one the system picks. */
  readonly port: number;
  /** The management API (`createSecurityApi()`). */
  readonly api: AdminMount;
  /**
   * The UI (`securityUi()` from `@bunnery/ui/security`), when served
   * here. Its `basePath` may not equal or sit under the API's (a
   * `ConfigError`); the API's may sit under the UI's, as the two packages'
   * defaults do (`/security/api` and `/security`).
   */
  readonly ui?: AdminMount;
  /**
   * Bind a public or wildcard address (`0.0.0.0`, `::`, a public IP, a host
   * name). Refused unless it is set and the listener requires client
   * certificates (`tls.requestCert: true` with a `tls.ca` of your own, and
   * `tls.rejectUnauthorized` not `false`) or sits behind a trusted proxy
   * (`trustProxy`). Default `false`.
   */
  readonly allowPublicBind?: boolean;
  /**
   * TLS, as `Bun.serve` takes it. For client certificates: `requestCert:
   * true` and the `ca` that signs them; `rejectUnauthorized` is then set to
   * `true` unless given, and a public bind refuses `false`, which would
   * admit a client with no certificate. The listener verifies a certificate
   * but cannot say which one it was, so an agent key made with
   * `certificate` is always refused here: serve the API through
   * `serveMtls()`, or behind a proxy that forwards the certificate
   * (`forwardedClientCertificate()`), for those keys.
   */
  readonly tls?: Readonly<Record<string, unknown>> & {
    /** Ask each client for a certificate. */
    readonly requestCert?: boolean;
    /** Refuse a client whose certificate is missing or not signed by `ca`. */
    readonly rejectUnauthorized?: boolean;
  };
  /** The proxies in front of the listener (@bunnery/common's trust-proxy). */
  readonly trustProxy?: TrustProxyOption;
  /** An engine of the control plane's own, installed on the listener's routes. */
  readonly security?: Security<BunRequest>;
  /** Where errors are logged. */
  readonly logger?: LoggerLike;
}

/** The running admin listener. */
export interface AdminListener {
  /** Its URL. */
  readonly url: string;
  /** The port it bound. */
  readonly port: number;
  /** The adapter, for more routes. */
  readonly adapter: BunHttpAdapter;
  /** Stops it. */
  readonly close: () => Promise<void>;
}

/**
 * Whether `tls` makes every client present a certificate signed by a CA of
 * the app's own. `requestCert` alone only asks: with `rejectUnauthorized:
 * false` a client with no certificate is still served, and without a `ca`
 * the public roots decide.
 */
function requiresClientCertificates(tls: SecureAdminOptions["tls"]): boolean {
  if (tls?.requestCert !== true || tls.rejectUnauthorized === false)
    return false;
  const ca = tls.ca;
  return Array.isArray(ca)
    ? ca.length > 0
    : ca !== undefined && ca !== null && ca !== "";
}

/** The TLS handed to the server: client certificates enforced when requested. */
function serveTls(
  tls: NonNullable<SecureAdminOptions["tls"]>,
): NonNullable<SecureAdminOptions["tls"]> {
  return tls.requestCert === true && tls.rejectUnauthorized === undefined
    ? { ...tls, rejectUnauthorized: true }
    : tls;
}

/** Whether `hostname` binds only loopback or internal addresses. */
export function isPrivateBind(hostname: string): boolean {
  if (hostname === "localhost") return true;
  const parsed = parseAddress(hostname.replaceAll(/^\[|\]$/g, ""));
  if (parsed === null) return false;
  if (hostname === "0.0.0.0" || hostname === "::" || hostname === "[::]")
    return false;
  return INTERNAL_RANGES.some((range) => {
    const cidr = parseCidr(range);
    return cidr !== null && cidrContains(cidr, parsed);
  });
}

/**
 * Starts the admin listener and mounts the API (and the UI) on it. Throws
 * a `ConfigError` for a public bind it was not allowed, or a UI mounted
 * at or under the API's path.
 */
export async function secureAdmin(
  options: SecureAdminOptions,
): Promise<AdminListener> {
  const hostname = options.hostname ?? "127.0.0.1";
  if (!isPrivateBind(hostname)) {
    const guarded =
      requiresClientCertificates(options.tls) ||
      options.trustProxy !== undefined;
    if (options.allowPublicBind !== true || !guarded) {
      throw new ConfigError(
        `secureAdmin(): "${hostname}" is not a loopback or internal address; the control plane never listens publicly unless allowPublicBind is set with required client certificates (tls.requestCert with your own tls.ca, and tls.rejectUnauthorized not false) or a trusted proxy`,
        { hostname },
      );
    }
  }
  if (options.ui !== undefined) {
    const api = options.api.basePath.replace(/\/+$/, "");
    const ui = options.ui.basePath.replace(/\/+$/, "");
    // The UI may not sit at or under the API: the API is mounted first and
    // would answer the UI's paths. The API under the UI (both packages'
    // defaults, `/security/api` and `/security`) is fine: the API still
    // answers first, and `securityUi()`'s router leaves the API's paths to it.
    if (api === ui || ui.startsWith(`${api}/`)) {
      throw new ConfigError(
        `secureAdmin(): the UI's basePath ${options.ui.basePath} may not equal or sit under the API's basePath ${options.api.basePath}, whose router would answer the UI's paths; mount the UI elsewhere (the API may sit under the UI)`,
        {
          api: options.api.basePath,
          ui: options.ui.basePath,
        },
      );
    }
  }
  const adapter = new BunHttpAdapter(0, {
    // Bodies are read on a route's first need, not before routing: an
    // agent's batch is authenticated while its body stream is still unread
    // (bytes the runtime has already buffered from the socket aside).
    request: { deferBody: true },
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.trustProxy === undefined
      ? {}
      : { trustProxy: options.trustProxy }),
  });
  if (options.security !== undefined) {
    await installSecurity(
      adapter,
      options.security,
      options.logger === undefined ? {} : { logger: options.logger },
    );
  }
  adapter.use(options.api.basePath, options.api.router);
  // The live channel's socket is the adapter's, added after the mount.
  options.api.live?.attach(adapter);
  if (options.ui !== undefined)
    adapter.use(options.ui.basePath, options.ui.router);
  const server = await adapter.setListenOptions({
    hostname,
    port: options.port,
    ...(options.tls === undefined ? {} : { tls: serveTls(options.tls) }),
  });
  const port = server?.port ?? options.port;
  const scheme = options.tls === undefined ? "http" : "https";
  const host =
    hostname.includes(":") && !hostname.startsWith("[")
      ? `[${hostname}]`
      : hostname;
  return {
    url: `${scheme}://${host}:${port}`,
    port,
    adapter,
    close: async () => {
      await adapter.close();
    },
  };
}
