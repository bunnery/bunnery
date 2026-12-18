/**
 * The types of `@bunnery/nest/encryption`.
 */
import type { WebSocketClientData } from "@bunnery/common";
import type { EncryptedRouteOptions } from "@bunnery/encryption/http";
import type { Decryptor, DecryptorOptions } from "@bunnery/encryption/server";
import type {
  InjectionToken,
  ModuleMetadata,
  OptionalFactoryDependency,
} from "@nestjs/common";

/** What the gateways of an application need beside the decryptor. */
export interface EncryptedGatewayOptions {
  /**
   * The path the client of a gateway connected to, when a proxy changes it on
   * the way: it is compared with the one the client sealed. With a `?` in it,
   * what follows is the client's query; without one, the query that arrived is
   * compared. Default: the path that arrived, `data.path`.
   */
  socketPath?: (data: WebSocketClientData) => string;
}

/**
 * The options of `@Encrypted()`. On a route, what `encryptedRoute()` of
 * `@bunnery/encryption/http` takes: one that is left out is the controller's,
 * when the handler is in a controller with `@Encrypted()` too, and then the
 * module's. On a gateway, `socketPath` alone, or else the module's.
 */
export interface EncryptedOptions
  extends
    Omit<EncryptedRouteOptions, "replay" | "logger">,
    EncryptedGatewayOptions {
  /**
   * Refuse a request that was received before, and one that is too old to
   * tell: where the ids seen are kept, and for how long. `false` turns off
   * what the module or the controller set. Default: off.
   */
  replay?: EncryptedRouteOptions["replay"] | false;
}

/** Where the decryptor comes from: `createDecryptor()`'s options, or one made elsewhere. */
export type DecryptorSource =
  | (DecryptorOptions & {
      /** Not together with `keys`. */
      decryptor?: never;
    })
  | {
      /** What `createDecryptor()` returned, when the app made it itself. */
      decryptor: Decryptor;
      /** Not together with `decryptor`, which has its own. */
      keys?: never;
      /** Not together with `decryptor`, which has its own. */
      audience?: never;
      /** Not together with `decryptor`, which has its own. */
      requirePostQuantum?: never;
    };

/** What `EncryptionModule` does beside making the decryptor. */
export interface EncryptionModuleSettings
  extends Omit<EncryptedRouteOptions, "logger">, EncryptedGatewayOptions {
  /**
   * The path of a `GET` route that answers the current public key, for a
   * frontend that does not have it built in, such as `"/encryption-keys"`.
   * It is the path as the browser calls it: a global prefix is not added.
   * CORS and what else `app.use()` adds apply to it, guards do not. Whoever
   * can change the reply on its way can put a key of their own in it.
   * Default: no such route.
   */
  publicKeysPath?: string;
}

/**
 * The options of `EncryptionModule.forRoot()`: where the decryptor comes from,
 * the defaults of every `@Encrypted()` (`required`, `path`, `maxBytes`,
 * `replay` for routes, `socketPath` for gateways), and whether the module is global.
 */
export type EncryptionModuleOptions = DecryptorSource &
  EncryptionModuleSettings & {
    /**
     * Whether the module is global (Nest's `DynamicModule.global`), so
     * `@Encrypted()` and `@InjectDecryptor()` work in every module without
     * importing it. Default `true`.
     */
    global?: boolean;
  };

/**
 * `EncryptionModule.forRootAsync()`'s options: a factory for what `forRoot()`
 * takes, with injection, so the keys can come from the application's own
 * providers (its configuration, a secret manager).
 */
export interface EncryptionModuleAsyncOptions extends Pick<
  ModuleMetadata,
  "imports"
> {
  /** Whether the module is global, as in {@link EncryptionModuleOptions}. Default `true`. */
  readonly global?: boolean;
  /** Providers injected into {@link useFactory}: singletons, as there is one decryptor. */
  readonly inject?: (InjectionToken | OptionalFactoryDependency)[];
  /** Builds the options with whatever {@link inject} resolved, once per application, while Nest builds it. */
  readonly useFactory: (
    ...args: never[]
  ) =>
    | (DecryptorSource & EncryptionModuleSettings)
    | Promise<DecryptorSource & EncryptionModuleSettings>;
}
