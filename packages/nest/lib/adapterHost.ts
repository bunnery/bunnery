/**
 * The application's HTTP adapter for a provider built before it is known.
 *
 * `NestFactory.create(AppModule, adapter)` sets `HttpAdapterHost.httpAdapter`
 * before it builds any provider. `Test.createTestingModule().compile()`
 * builds the providers first, and the adapter arrives only with
 * `createNestApplication(adapter)`, which sets it before the application is
 * constructed and so before `init()` registers Nest's body parsers,
 * middleware and routes. `onModuleInit` would be too late: Nest calls it
 * after all of those are on the router.
 */
import type { AbstractHttpAdapter, HttpAdapterHost } from "@nestjs/core";

/**
 * Calls `attach` with the application's HTTP adapter as soon as Nest has
 * one: at once when `host` holds it already, otherwise as Nest sets it
 * (`HttpAdapterHost.init$`). Returns the check to run at `onModuleInit`,
 * which throws what `attach` threw, or calls `attach` with `undefined` when
 * no adapter was ever set (an application context, which serves no HTTP),
 * so that its refusal is the one a missing adapter gets.
 *
 * An `attach` that throws at once throws out of this call: the provider's
 * construction fails, as it did before an adapter could arrive later.
 */
export function whenAdapter(
  host: HttpAdapterHost<AbstractHttpAdapter>,
  attach: (adapter: AbstractHttpAdapter | undefined) => void,
): () => void {
  const present: AbstractHttpAdapter | undefined = host.httpAdapter;
  if (present !== undefined) {
    attach(present);
    return noCheck;
  }
  let arrived = false;
  let failure: Error | undefined;
  const subscription = host.init$.subscribe(() => {
    arrived = true;
    try {
      attach(host.httpAdapter);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
  });
  return () => {
    if (failure !== undefined) throw failure;
    if (arrived) return;
    subscription.unsubscribe();
    attach(undefined);
  };
}

/** The check of an adapter that was there at once: nothing left to check. */
function noCheck(): void {
  // Attached while the provider was built.
}
