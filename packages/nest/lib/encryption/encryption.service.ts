/**
 * `EncryptionService`: the decryptor of a Nest application, and
 * `@bunnery/encryption`'s `encryptedRoute()` for each route that has
 * `@Encrypted()`.
 */
import type {
  BunRequest,
  BunResponse,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { Decryptor } from "@bunnery/encryption/server";
import type { AbstractHttpAdapter, ModulesContainer } from "@nestjs/core";
import type {
  DecryptorSource,
  EncryptedOptions,
  EncryptionModuleSettings,
} from "./encryption.interface";
import { ConfigError } from "@bunnery/common";
import { encryptedRoute, publicKeys } from "@bunnery/encryption/http";
import { MEDIA_TYPE } from "@bunnery/encryption/lib/format";
import { createDecryptor } from "@bunnery/encryption/server";
import { Logger } from "@nestjs/common";
import { MetadataScanner } from "@nestjs/core";
import { BunHttpAdapter } from "../BunHttpAdapter";
import { ENCRYPTED_METADATA } from "./encryption.constants";

/** A controller, or another class Nest knows. */
type Class = abstract new (...args: never[]) => unknown;
/** A method of one. */
type Method = (...args: never[]) => unknown;

/** Nest's `METHOD_METADATA` (`@nestjs/common/constants`), by value: what marks a method as a route. */
const NEST_METHOD_METADATA = "method";

/** The extension of an OpenAPI operation that says a route is encrypted, as `encryptedRoute()` writes it. */
const EXTENSION = { "x-bunnery-encryption": { mediaType: MEDIA_TYPE } };

/**
 * The metadata keys under which a method carries extensions of its operation,
 * each written by value: the one @bunnery/common's `listRoutes()` reads, from
 * the handler Nest registers, onto which Nest copies a method's metadata; and
 * the one `@nestjs/swagger`'s `@ApiExtension()` writes.
 */
const EXTENSION_METADATA: readonly (string | symbol)[] = [
  Symbol.for("@bunnery/common.operationExtensions"),
  "swagger/apiExtension",
];

/** What `@Encrypted()` recorded on a class or a method, a base class's included. */
function optionsOn(target: object): EncryptedOptions | undefined {
  return Reflect.getMetadata(ENCRYPTED_METADATA, target) as
    EncryptedOptions | undefined;
}

/** The options that are set: one left `undefined` is one left out. */
function given(options: EncryptedOptions | undefined): EncryptedOptions {
  return Object.fromEntries(
    Object.entries(options ?? {}).filter(([, value]) => value !== undefined),
  );
}

/** A class's methods by name, those of its base classes included. */
function methodsOf({ prototype }: Class): [name: string, method: Method][] {
  const methods = prototype as Record<string, Method>;
  return new MetadataScanner()
    .getAllMethodNames(methods)
    .map((name) => [name, methods[name]!]);
}

/** The classes of `wrappers`. A factory provider's metatype is its function, which has no class to look at. */
function classesOf(
  wrappers: Iterable<{ metatype: unknown; inject?: unknown }>,
): Class[] {
  const classes: Class[] = [];
  for (const { metatype, inject } of wrappers)
    if (
      typeof metatype === "function" &&
      !Array.isArray(inject) &&
      typeof metatype.prototype === "object" &&
      metatype.prototype !== null
    )
      classes.push(metatype as Class);
  return classes;
}

/**
 * Makes the decryptor and opens the requests of `@Encrypted()` routes with it.
 * Built while Nest builds the application, when every controller is known:
 * what is wrong with an `@Encrypted()` fails there, not at the first request.
 * Provided by `EncryptionModule`, whose guard injects it; not exported from
 * the entry.
 */
export class EncryptionService {
  /** Opens requests and single values. */
  readonly decryptor: Decryptor;

  /** The options of every `@Encrypted()` that does not give its own. */
  readonly #defaults: EncryptedOptions;
  /** Where the public key is served, if anywhere. */
  readonly #publicKeysPath: string | undefined;
  /** The middleware of each route: a method inherited by two controllers may have the options of each. */
  readonly #middleware = new WeakMap<
    Class,
    WeakMap<object, RouterMiddlewareHandler>
  >();

  constructor(
    /** The module's options. */
    options: DecryptorSource & EncryptionModuleSettings,
    /** The application's HTTP adapter; `undefined` in one without HTTP, which can still open single values. */
    private readonly adapter: AbstractHttpAdapter | null | undefined,
    /** The application's modules, for its controllers. */
    modules: ModulesContainer,
    /** What made it, for error messages. */
    private readonly where = "EncryptionModule.forRoot()",
  ) {
    if (typeof options !== "object" || options === null)
      throw new ConfigError(`${where}: pass an object with the keys`);
    const { required, path, maxBytes, replay, publicKeysPath } = options;
    if (options.decryptor === undefined) {
      const { keys, audience, requirePostQuantum } = options;
      this.decryptor = this.#checked(() =>
        createDecryptor({ keys, audience, requirePostQuantum }),
      );
    } else {
      if (
        options.keys !== undefined ||
        options.audience !== undefined ||
        options.requirePostQuantum !== undefined
      )
        throw new ConfigError(
          `${where}: pass either a decryptor, or the options to make one`,
        );
      this.decryptor = options.decryptor;
    }
    if (
      publicKeysPath !== undefined &&
      !(typeof publicKeysPath === "string" && publicKeysPath.startsWith("/"))
    )
      throw new ConfigError(
        `${where}: publicKeysPath must be a path that starts with "/"`,
      );
    this.#defaults = given({ required, path, maxBytes, replay });
    this.#publicKeysPath = publicKeysPath;
    // Checked here, as an app may have no route that uses them yet.
    this.#checked(() => this.#build({}));
    if (publicKeysPath !== undefined) this.#bunAdapter();
    this.#explore(modules);
  }

  /** Puts the public key route on the adapter, when there is one. */
  mountPublicKeys(): void {
    if (this.#publicKeysPath !== undefined)
      this.#bunAdapter()?.get(this.#publicKeysPath, publicKeys(this.decryptor));
  }

  /**
   * Opens `req` for the route `controller.handler`, and answers `true`.
   *
   * A request that is refused has been answered by then, in plain text and
   * with the `code` the client acts on, so the promise stays pending and Nest
   * does nothing more with the request: `false`, or an error, would have an
   * exception filter answer it in some other form. The adapter waits for the
   * answer, not for this.
   */
  open(
    controller: Class,
    handler: object,
    req: BunRequest,
    res: BunResponse,
  ): Promise<true> {
    return new Promise((resolve, reject) => {
      const fail = (error: unknown) => reject(error as Error);
      const middleware = this.#middlewareOf(controller, handler);
      Promise.resolve(
        middleware(req, res, (error?: unknown) => {
          if (error === undefined || error === null) resolve(true);
          else fail(error);
        }),
      ).catch(fail);
    });
  }

  /** The `encryptedRoute()` of a route, with the options of its handler, its controller and the module. */
  #middlewareOf(controller: Class, handler: object): RouterMiddlewareHandler {
    let ofClass = this.#middleware.get(controller);
    if (ofClass === undefined)
      this.#middleware.set(controller, (ofClass = new WeakMap()));
    let middleware = ofClass.get(handler);
    if (middleware === undefined)
      ofClass.set(
        handler,
        (middleware = this.#build({
          ...given(optionsOn(controller)),
          ...given(optionsOn(handler)),
        })),
      );
    return middleware;
  }

  /** `encryptedRoute()` with `options` over the module's. */
  #build(options: EncryptedOptions): RouterMiddlewareHandler {
    const { replay, ...rest } = { ...this.#defaults, ...options };
    return encryptedRoute(this.decryptor, {
      ...rest,
      ...(replay === undefined || replay === false ? {} : { replay }),
    });
  }

  /** What `make` answers; what is wrong with an option, as an error that says where it was given. */
  #checked<T>(make: () => T, where = this.where): T {
    try {
      return make();
    } catch (error) {
      throw new ConfigError(`${where}: ${(error as Error).message}`);
    }
  }

  /** The adapter, which opens requests and encrypts replies; `undefined` in an application without HTTP. */
  #bunAdapter(): BunHttpAdapter | undefined {
    const { adapter } = this;
    if (adapter === undefined || adapter === null) return undefined;
    if (!(adapter instanceof BunHttpAdapter))
      throw new ConfigError(
        `${this.where}: the application must be served by @bunnery/nest's BunHttpAdapter`,
        { adapter: adapter.constructor?.name ?? typeof adapter },
      );
    return adapter;
  }

  /**
   * Looks at every `@Encrypted()` of the application: refuses one that covers
   * no HTTP route, checks the options of the others, and documents their
   * routes.
   */
  #explore(modules: ModulesContainer): void {
    const controllers = new Set<Class>();
    const providers = new Set<Class>();
    for (const module of modules.values()) {
      for (const found of classesOf(module.controllers.values()))
        controllers.add(found);
      for (const found of classesOf(module.providers.values()))
        providers.add(found);
    }

    const refuse = (name: string): never => {
      throw new ConfigError(
        `@Encrypted() on ${name}: it covers the HTTP routes of controllers only, not gateways, message handlers or other providers`,
      );
    };
    for (const provider of providers) {
      if (controllers.has(provider)) continue;
      if (optionsOn(provider) !== undefined) refuse(provider.name);
      for (const [name, method] of methodsOf(provider))
        if (optionsOn(method) !== undefined) refuse(`${provider.name}.${name}`);
    }

    /** The methods of encrypted routes, with the name of one. */
    const encrypted = new Map<Method, string>();
    /** The methods of the other routes, the same. */
    const plain = new Map<Method, string>();
    for (const controller of controllers) {
      const ofClass = optionsOn(controller) !== undefined;
      for (const [name, method] of methodsOf(controller)) {
        const route = `${controller.name}.${name}`;
        const isRoute =
          Reflect.getMetadata(NEST_METHOD_METADATA, method) !== undefined;
        const own = optionsOn(method) !== undefined;
        if (!isRoute) {
          if (own || (ofClass && isMessageHandler(method))) refuse(route);
        } else if (ofClass || own) {
          this.#checked(
            () => this.#middlewareOf(controller, method),
            `@Encrypted() on ${route}`,
          );
          encrypted.set(method, route);
        } else {
          plain.set(method, route);
        }
      }
    }
    if (encrypted.size > 0) this.#bunAdapter();
    for (const [method, route] of encrypted) {
      const other = plain.get(method);
      // One method, inherited by both: a document could only say the same of each.
      if (other !== undefined) {
        new Logger("EncryptionModule").warn(
          `${route} is encrypted and ${other} is not, and both are the same inherited method: an OpenAPI document does not say that ${route} is encrypted. Override the method in one of the two controllers`,
        );
        continue;
      }
      for (const key of EXTENSION_METADATA)
        Reflect.defineMetadata(
          key,
          {
            ...(Reflect.getMetadata(key, method) as object | undefined),
            ...EXTENSION,
          },
          method,
        );
    }
  }
}

/** Whether `method` has one of `@nestjs/microservices`' `@MessagePattern()` and `@EventPattern()`. */
function isMessageHandler(method: Method): boolean {
  return Reflect.getMetadata("microservices:pattern", method) !== undefined;
}
