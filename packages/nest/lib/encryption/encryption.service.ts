/**
 * `EncryptionService`: the decryptor of a Nest application,
 * `@bunnery/encryption`'s `encryptedRoute()` for each route that has
 * `@Encrypted()`, and what the WebSocket adapter opens the messages of
 * encrypted gateways with.
 */
import type {
  BunRequest,
  BunResponse,
  ChannelHandlerOptions,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { Decryptor } from "@bunnery/encryption/server";
import type {
  HttpAdapterHost,
  ModulesContainer,
  NestContainer,
} from "@nestjs/core";
import type { InstanceWrapper } from "@nestjs/core/injector/instance-wrapper.js";
import type { ReflectedMethod } from "../reflection";
import type {
  DecryptorSource,
  EncryptedOptions,
  EncryptionModuleSettings,
} from "./encryption.interface";
import { ConfigError } from "@bunnery/common";
import { encryptedRoute, publicKeys } from "@bunnery/encryption/http";
import { MEDIA_TYPE } from "@bunnery/encryption/lib/format";
import { createDecryptor } from "@bunnery/encryption/server";
import { readError } from "@bunnery/common/contract";
import { Logger } from "@nestjs/common";
import { MetadataScanner } from "@nestjs/core";
import type { DeclaredGateway } from "../gatewayEncryption";
import { BunHttpAdapter } from "../BunHttpAdapter";
import { BunWebSocketAdapter } from "../BunWebSocketAdapter";
import { declareGateways, gatewaysNotServed } from "../gatewayEncryption";
import { gatewayRoute } from "../gatewayRoute";
import { watchGateways } from "../gatewayWiring";
import {
  fieldOf,
  isClass,
  methodOf,
  readMetadata,
  readMetadataObject,
  readObject,
} from "../reflection";
import { ENCRYPTED_METADATA } from "./encryption.constants";

/** A controller, or another class Nest knows. */
type Class = abstract new (...args: never[]) => object;
/** One of the application's modules. */
type Module = ModulesContainer extends Map<string, infer M> ? M : never;
/** A method of one. */
type Method = ReflectedMethod;

/** Nest's `METHOD_METADATA` (`@nestjs/common/constants`), by value: what marks a method as a route. */
const NEST_METHOD_METADATA = "method";

/** `@nestjs/websockets`' metadata keys, by value: it is an optional peer. */
const GATEWAY = {
  /** `true` on a gateway's class. */
  mark: "websockets:is_gateway",
  /** The options of its `@WebSocketGateway()`. */
  options: "websockets:gateway_options",
  /** Its port, `0` for none. */
  port: "port",
  /** `true` on a `@SubscribeMessage()` method. */
  handler: "websockets:message_mapping",
} as const;

/** The options of `@Encrypted()` that only a route has. */
const ROUTE_OPTIONS = ["required", "path", "maxBytes", "replay"] as const;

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

/**
 * Where `encryptedRoute()` logs, such as its warning about `required: false`
 * in production: Nest's logger, so it reaches the application's
 * (`app.useLogger()`, `NestFactory.create()`'s `logger`). Without a context of
 * its own: the context is the name `encryptedRoute()` gives its records,
 * `bun-encryption`, where one here would be printed beside it as a second
 * message.
 */
const ROUTE_LOGGER = new Logger();

/** Whether `gateway` has `@Encrypted()`. */
const isEncrypted = ({ encryption }: DeclaredGateway): boolean =>
  encryption !== undefined;

/** What `@Encrypted()` recorded on a class or a method, a base class's included. */
function optionsOn(target: object): EncryptedOptions | undefined {
  return readMetadata(isEncryptedOptions, ENCRYPTED_METADATA, target);
}

/** Whether `value` is what `@Encrypted()` records (a copy of the options it checked). */
function isEncryptedOptions(value: unknown): value is EncryptedOptions {
  return typeof value === "object" && value !== null;
}

/** Whether `value` is a class: a function with a prototype object. */
function isClassValue(value: unknown): value is Class {
  return isClass(value);
}

/** Whether `value` is a `socketPath` function. */
function isSocketPath(
  value: unknown,
): value is NonNullable<EncryptedOptions["socketPath"]> {
  return typeof value === "function";
}

/** A string, or `undefined` for anything else. */
function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The options that are set: one left `undefined` is one left out. */
function given(options: EncryptedOptions | undefined): EncryptedOptions {
  return Object.fromEntries(
    Object.entries(options ?? {}).filter(([, value]) => value !== undefined),
  );
}

/** A class's methods by name, those of its base classes included. */
function methodsOf(owner: Class): [name: string, method: Method][] {
  const prototype = fieldOf(owner, "prototype", readObject);
  if (prototype === undefined) return [];
  const methods: [name: string, method: Method][] = [];
  for (const name of new MetadataScanner().getAllMethodNames(prototype)) {
    const method = methodOf(prototype, name);
    if (method !== undefined) methods.push([name, method]);
  }
  return methods;
}

/** The classes of `wrappers`. A factory provider's metatype is its function, which has no class to look at. */
function classesOf(
  wrappers: Iterable<Pick<InstanceWrapper, "metatype" | "inject">>,
): Class[] {
  const classes: Class[] = [];
  for (const { metatype, inject } of wrappers)
    if (!Array.isArray(inject) && isClassValue(metatype))
      classes.push(metatype);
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
  /** The `socketPath` of every gateway that does not give its own. */
  readonly #socketPath: EncryptedOptions["socketPath"];
  /** What makes {@link decryptor}; its own `decryptor` when the module was given one. */
  readonly #source: DecryptorSource;
  /** The application's gateways. */
  #gateways: readonly Gateway[] = [];
  /** Whether the application has encrypted routes. */
  #hasRoutes = false;
  /** What had no `@Encrypted()` when Nest read the application, with its name. */
  readonly #unmarked = new Map<object, string>();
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
    /**
     * Holds the application's HTTP adapter: none in one without HTTP, which
     * can still open single values, and none yet in one of `@nestjs/testing`,
     * which is given its adapter once its module is built.
     */
    private readonly host: HttpAdapterHost,
    /** The application's modules, for its controllers and gateways. */
    modules: ModulesContainer,
    /** What made it, for error messages. */
    private readonly where = "EncryptionModule.forRoot()",
  ) {
    if (typeof options !== "object" || options === null)
      throw new ConfigError(`${where}: pass an object with the keys`);
    const { required, path, maxBytes, replay, socketPath, publicKeysPath } =
      options;
    if (options.decryptor === undefined) {
      const { keys, audience, requirePostQuantum } = options;
      this.#source = { keys, audience, requirePostQuantum };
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
      this.#source = { decryptor: options.decryptor };
    }
    if (
      publicKeysPath !== undefined &&
      !(typeof publicKeysPath === "string" && publicKeysPath.startsWith("/"))
    )
      throw new ConfigError(
        `${where}: publicKeysPath must be a path that starts with "/"`,
      );
    this.#defaults = given({ required, path, maxBytes, replay });
    this.#socketPath = this.#checkSocketPath(socketPath, this.where);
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
   * Refuses an application that would serve in plain text what has
   * `@Encrypted()`, or would open it with the wrong keys. Asked once Nest has
   * wired the gateways: what serves them, on which port, and the module of
   * each are known by then.
   */
  check(container: NestContainer | undefined): void {
    for (const [target, name] of this.#unmarked)
      if (optionsOn(target) !== undefined)
        throw new ConfigError(
          `@Encrypted() on ${name}: it was put there after the application was created, which is too late to have an effect`,
        );
    const encrypted = this.#gateways.filter(isEncrypted);
    const adapter =
      this.#hasRoutes || encrypted.length > 0 ? this.#bunAdapter() : undefined;
    if (encrypted.length === 0) return;

    const sockets = container?.applicationConfig?.getIoAdapter();
    this.#checkShared(
      sockets instanceof BunWebSocketAdapter ? sockets.port : undefined,
    );
    // Without HTTP, a microservice serves its gateways and an application
    // context does not: Nest has given the first a WebSocket adapter.
    const elsewhere =
      adapter !== undefined
        ? gatewaysNotServed(adapter.instance)
        : sockets
          ? encrypted
          : [];
    if (elsewhere.length > 0)
      throw new ConfigError(
        `@Encrypted() on ${elsewhere.map(({ name }) => name).join(", ")}: the application's gateways must be served by @bunnery/nest's BunWebSocketAdapter, made with the application: app.useWebSocketAdapter(new BunWebSocketAdapter({ httpAdapter: app.getHttpAdapter() }))`,
      );
  }

  /**
   * Refuses gateways that share their connections and do not agree on their
   * encryption. `sharedPort` is the port of the application's own server, when
   * it has one by now: a gateway that names it is on the same server as one
   * that names none.
   */
  #checkShared(sharedPort: number | undefined): void {
    const portOf = ({ port }: Gateway) => (port === sharedPort ? 0 : port);
    for (const [at, one] of this.#gateways.entries())
      for (const other of this.#gateways.slice(at + 1)) {
        if (
          portOf(one) !== portOf(other) ||
          !overlap(one.route, other.route) ||
          (!isEncrypted(one) && !isEncrypted(other))
        )
          continue;
        const shared = `${one.name} and ${other.name} share their connections, on ${one.route === other.route ? one.route : `${one.route} and ${other.route}`}, and`;
        if (isEncrypted(one) !== isEncrypted(other))
          throw new ConfigError(
            `${shared} @Encrypted() is on one of them only: put it on both, or give them different paths`,
          );
        const [its, others] = [one, other].map(({ module, gateway }) => {
          const service = serviceOf(module);
          return {
            ...service.#source,
            socketPath: service.#gatewayOptions(gateway).path,
          };
        });
        if (!Bun.deepEquals(its, others))
          throw new ConfigError(
            `${shared} each has another decryptor or socketPath: have both modules use one EncryptionModule and one socketPath function, or give the gateways different paths`,
          );
      }
  }

  /** What opens the messages of the clients of `gateway`. */
  #gatewayOptions(gateway: Class): ChannelHandlerOptions {
    return {
      decryptor: this.decryptor,
      path: optionsOn(gateway)?.socketPath ?? this.#socketPath,
    };
  }

  /** `socketPath`, when it is one. */
  #checkSocketPath(
    socketPath: unknown,
    where: string,
  ): EncryptedOptions["socketPath"] {
    if (socketPath === undefined) return undefined;
    if (!isSocketPath(socketPath))
      throw new ConfigError(`${where}: socketPath must be a function`);
    return socketPath;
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
      const middleware = this.#middlewareOf(controller, handler);
      Promise.resolve(
        middleware(req, res, (error) => {
          if (error === undefined || error === null) resolve(true);
          else reject(readError(error));
        }),
      ).catch((error: unknown) => {
        reject(readError(error));
      });
    });
  }

  /**
   * `encryptedRoute()` with `options` over the module's, for a mount that is
   * not a Nest route: better-auth's, under `AuthModule`'s `encrypted`. `where`
   * names it in the error for a wrong option.
   */
  routeFor(options: EncryptedOptions, where: string): RouterMiddlewareHandler {
    return this.#checked(() => {
      if (options.socketPath !== undefined)
        throw new TypeError("socketPath is for gateways; a route has path");
      return this.#build(given(options));
    }, where);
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
      logger: ROUTE_LOGGER,
    });
  }

  /** What `make` answers; what is wrong with an option, as an error that says where it was given. */
  #checked<T>(make: () => T, where = this.where): T {
    try {
      return make();
    } catch (error) {
      throw new ConfigError(`${where}: ${readError(error).message}`);
    }
  }

  /** The adapter, which opens requests and encrypts replies; `undefined` in an application without HTTP. */
  #bunAdapter(): BunHttpAdapter | undefined {
    // `undefined` in an application without HTTP, whatever Nest's type says.
    const adapter = readObject(this.host.httpAdapter);
    if (adapter === undefined) return undefined;
    if (!(adapter instanceof BunHttpAdapter))
      throw new ConfigError(
        `${this.where}: the application must be served by @bunnery/nest's BunHttpAdapter`,
        { adapter: adapter.constructor?.name ?? typeof adapter },
      );
    return adapter;
  }

  /**
   * Looks at every `@Encrypted()` of the application: refuses one that covers
   * neither an HTTP route nor a gateway, checks the options of the others, and
   * documents their routes.
   */
  #explore(modules: ModulesContainer): void {
    const controllers = new Set<Class>();
    const providers = new Set<Class>();
    /** The gateways in the order Nest creates them, each with the module it is in. */
    const gateways: [gateway: Class, module: Module][] = [];
    for (const module of modules.values()) {
      for (const found of classesOf(module.controllers.values()))
        controllers.add(found);
      for (const found of classesOf(module.providers.values())) {
        providers.add(found);
        if (Reflect.getMetadata(GATEWAY.mark, found) === true)
          gateways.push([found, module]);
      }
    }
    this.#exploreGateways(gateways, modules);
    const mark = (target: object, name: string): boolean => {
      if (optionsOn(target) !== undefined) return true;
      this.#unmarked.set(target, name);
      return false;
    };

    const refuse = (name: string): never => {
      throw new ConfigError(
        `@Encrypted() on ${name}: it covers the HTTP routes of controllers and whole gateways only, not message handlers or other providers`,
      );
    };
    const isGateway = new Set(gateways.map(([gateway]) => gateway));
    for (const provider of providers) {
      if (controllers.has(provider)) continue;
      if (mark(provider, provider.name) && !isGateway.has(provider))
        refuse(provider.name);
      for (const [name, method] of methodsOf(provider))
        if (optionsOn(method) !== undefined) {
          if (Reflect.getMetadata(GATEWAY.handler, method) === true)
            throw new ConfigError(
              `@Encrypted() on ${provider.name}.${name}: a connection is encrypted as a whole, so put it on ${provider.name}`,
            );
          refuse(`${provider.name}.${name}`);
        }
    }

    /** The methods of encrypted routes, with the name of one. */
    const encrypted = new Map<Method, string>();
    /** The methods of the other routes, the same. */
    const plain = new Map<Method, string>();
    for (const controller of controllers) {
      const ofClass = mark(controller, controller.name);
      for (const [name, method] of methodsOf(controller)) {
        const route = `${controller.name}.${name}`;
        const isRoute =
          Reflect.getMetadata(NEST_METHOD_METADATA, method) !== undefined;
        const own = mark(method, route);
        if (!isRoute) {
          if (own || (ofClass && isMessageHandler(method))) refuse(route);
        } else if (ofClass || own) {
          this.#checked(() => {
            if (
              optionsOn(controller)?.socketPath !== undefined ||
              optionsOn(method)?.socketPath !== undefined
            )
              throw new TypeError(
                "socketPath is for gateways; a route has path",
              );
            this.#middlewareOf(controller, method);
          }, `@Encrypted() on ${route}`);
          encrypted.set(method, route);
        } else {
          plain.set(method, route);
        }
      }
    }
    this.#hasRoutes = encrypted.size > 0;
    if (this.#hasRoutes) this.#bunAdapter();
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
          { ...readMetadataObject(key, method), ...EXTENSION },
          method,
        );
    }
  }

  /**
   * Declares the application's gateways to the WebSocket adapter, the plain
   * ones too, as soon as the application has an HTTP adapter: before Nest
   * wires any, so before a client can connect. Refuses options that a
   * connection has no use for.
   */
  #exploreGateways(
    found: readonly [gateway: Class, module: Module][],
    modules: ModulesContainer,
  ): void {
    this.#gateways = found.map(([gateway, module]): Gateway => {
      const options = readMetadataObject(GATEWAY.options, gateway);
      const path = fieldOf(options, "path", readString);
      const namespace = fieldOf(options, "namespace", readString);
      const own = optionsOn(gateway);
      if (own !== undefined) this.#checkGateway(gateway, own);
      return {
        gateway,
        module,
        name: gateway.name,
        port: Number(Reflect.getMetadata(GATEWAY.port, gateway)) || 0,
        route: gatewayRoute(path, namespace),
        // Asked later: the guard of the gateway's module knows which
        // `EncryptionModule` that module has, once Nest has built it.
        ...(own !== undefined && {
          encryption: () => serviceOf(module).#gatewayOptions(gateway),
        }),
      };
    });
    if (!this.#gateways.some(isEncrypted)) return;
    if (!watchGateways())
      throw new ConfigError(
        "@Encrypted() on a gateway: this version of @nestjs/websockets is not supported",
      );
    this.#bunAdapter();
    this.host.init$.subscribe(() => {
      const { httpAdapter } = this.host;
      if (httpAdapter instanceof BunHttpAdapter)
        declareGateways(httpAdapter.instance, modules, this.#gateways);
    });
  }

  /** Refuses the options of `@Encrypted()` on `gateway` that are wrong. */
  #checkGateway(gateway: Class, own: EncryptedOptions): void {
    const where = `@Encrypted() on ${gateway.name}`;
    const route = ROUTE_OPTIONS.filter((name) => own[name] !== undefined);
    if (route.length > 0)
      throw new ConfigError(
        `${where}: ${route.join(", ")} ${route.length > 1 ? "are" : "is"} for HTTP routes; a gateway takes socketPath`,
      );
    this.#checkSocketPath(own.socketPath, where);
  }
}

/** A gateway as it is compared with the others. */
interface Gateway extends DeclaredGateway {
  /** Its class. */
  readonly gateway: Class;
  /** The module it is in. */
  readonly module: Module;
}

/** Whether one connection can reach both routes; one that ends in a wildcard is every path below it. */
function overlap(a: string, b: string): boolean {
  const covers = (route: string, other: string): boolean =>
    route.endsWith("/*") &&
    (other === route.slice(0, -2) || other.startsWith(route.slice(0, -1)));
  return a === b || covers(a, b) || covers(b, a);
}

/** The `EncryptionService` of `module`, which Nest gave the guard of its `@Encrypted()`. */
function serviceOf(module: Module): EncryptionService {
  for (const { instance } of module.injectables.values()) {
    const service = fieldOf(new Object(instance), "service", readObject);
    if (service instanceof EncryptionService) return service;
  }
  throw new ConfigError(
    "The gateway's module has no EncryptionModule to take its keys from",
  );
}

/** Whether `method` has one of `@nestjs/microservices`' `@MessagePattern()` and `@EventPattern()`. */
function isMessageHandler(method: Method): boolean {
  return Reflect.getMetadata("microservices:pattern", method) !== undefined;
}
