/**
 * The optional Nest peers this package loads at run time, only where they
 * run: `@nestjs/websockets` where a gateway runs. Each is declared here as
 * the slice this package uses, so no declaration of this package imports the
 * peer, and checked member by member as it loads (see `hasMethods`).
 * Internal.
 */
import { hasMethods } from "./reflection";

/**
 * The slice of `@nestjs/websockets` a gateway's refusal is built and sent
 * through.
 */
export interface NestWebSockets {
  /** Nest's `WsException`: built with an object, emitted verbatim. */
  WsException: new (error: object) => Error;
  /** Nest's base filter, whose `handleError` emits the `exception` event. */
  BaseWsExceptionFilter: new () => {
    /** Emits `exception` to `client`, as Nest does for a thrown `WsException`. */
    handleError: (client: object, exception: Error) => void;
  };
}

/** `@nestjs/websockets`, checked; a module without the slice's members is refused. */
function readNestWebSockets(module: unknown): NestWebSockets {
  if (
    !hasMethods<NestWebSockets>(module, [
      "WsException",
      "BaseWsExceptionFilter",
    ])
  ) {
    throw new TypeError(
      '@nestjs/websockets did not load as expected: it has no "WsException" or "BaseWsExceptionFilter"',
    );
  }
  return module;
}

/** {@link loadNestWebSockets}'s module, once loaded. */
let webSockets: NestWebSockets | undefined;

/**
 * `@nestjs/websockets`, loaded (once) where a gateway runs, so it is installed.
 *
 * @throws the `require`'s error when it is not installed.
 */
export function loadNestWebSockets(): NestWebSockets {
  if (webSockets !== undefined) return webSockets;
  // A constant `require` in a `try`: `bun build` bundles it where the package
  // is installed and still builds an app without it, which a `require`
  // outside a `try` fails. The catch only rethrows, on purpose.
  // eslint-disable-next-line no-useless-catch
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    webSockets = readNestWebSockets(require("@nestjs/websockets"));
    return webSockets;
  } catch (error) {
    throw error;
  }
}
