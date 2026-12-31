/**
 * The guard of `@bunnery/nest/mtls`: `requireClientCertificate()` of
 * `@bunnery/common/mtls` in front of a controller or a route.
 */
import type {
  BunRequest,
  BunResponse,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { Thrown } from "@bunnery/common/lib/utils/thrown";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { ClientCertificateGuardOptions } from "./mtls.interface";
import { ConfigError } from "@bunnery/common";
import { requireClientCertificate } from "@bunnery/common/mtls";
import { Injectable } from "@nestjs/common";

/** A promise that never settles: the request has been answered. */
function answered(): Promise<boolean> {
  return new Promise<boolean>(() => undefined);
}

/**
 * Refuses a request without a believed client certificate, or with one that
 * matches none of the options, with the answer `requireClientCertificate()`
 * of `@bunnery/common/mtls` gives: `401` `application/problem+json` with the
 * `code` `client-certificate-required` or `client-certificate-unknown`, and
 * `Cache-Control: no-store`. The matching is that function's: by
 * `thumbprints` (two during a rotation, or a function returning the current
 * list), by URI subject alternative names (`uris`), or by a `match` of your
 * own. With no option, any believed certificate passes.
 *
 * ```ts
 * @Controller("partner")
 * @UseGuards(new ClientCertificateGuard({ thumbprints: ["CC60__qPq8xqEm_2DIxw7bpyjcgphI3r7K3_DlM8pds"] }))
 * export class PartnerController {}
 *
 * @UseGuards(ClientCertificateGuard) // any believed certificate
 * ```
 *
 * The refusal is written by the guard, not thrown: an exception filter
 * would answer it in another shape, and the client acts on the `code`. So
 * exception filters do not see it. A `match` or a `thumbprints` function
 * that throws is an error like any guard's, which the exception filters
 * answer.
 *
 * On a context other than HTTP it throws a `ConfigError`, never letting a
 * message through unchecked.
 *
 * @throws ConfigError at construction for a thumbprint that does not read as
 *   one, or a `match` that is not a function.
 */
export class ClientCertificateGuard implements CanActivate {
  /** `requireClientCertificate()` with the guard's options. */
  readonly #check: RouterMiddlewareHandler;

  constructor(
    /** What a certificate must match; see {@link ClientCertificateGuardOptions}. */
    options: ClientCertificateGuardOptions = {},
  ) {
    this.#check = requireClientCertificate(options);
  }

  /**
   * Answers `true` for a request whose certificate matches, synchronously
   * when nothing in the check is asynchronous. A refused request has been
   * answered by then, so the promise returned for it never settles and Nest
   * does nothing more with the request: `false` or an error would have an
   * exception filter answer it in another shape. The adapter waits for the
   * answer, not for this.
   */
  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    if (context.getType<string>() !== "http") {
      throw new ConfigError(
        `ClientCertificateGuard on ${context.getClass().name}.${context.getHandler().name}: it checks HTTP requests only, not a "${context.getType<string>()}" context`,
      );
    }
    const http = context.switchToHttp();
    const res = http.getResponse<BunResponse>();
    // 0: undecided, 1: passed, 2: failed with `failure`.
    let state = 0;
    let failure: Thrown;
    let pass: ((value: boolean) => void) | undefined;
    let fail: ((error: Thrown) => void) | undefined;
    const returned = this.#check(
      http.getRequest<BunRequest>(),
      res,
      (error) => {
        if (error === undefined) {
          if (pass === undefined) state = 1;
          else pass(true);
        } else if (fail === undefined) {
          state = 2;
          failure = error;
        } else {
          fail(error);
        }
      },
    );
    if (state === 1) return true;
    if (state === 2) throw failure;
    if (!(returned instanceof Promise)) return answered();
    return new Promise<boolean>((resolve, reject) => {
      pass = resolve;
      fail = reject;
      returned.catch(reject);
    });
  }
}

// `@Injectable()` by call: Bun reads the decorator options from the working
// directory's tsconfig (oven-sh/bun#28605), and the call behaves the same
// under either decorator semantics. With no constructor parameter recorded,
// Nest builds `@UseGuards(ClientCertificateGuard)` with no options.
Injectable()(ClientCertificateGuard);
