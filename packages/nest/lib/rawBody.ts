/**
 * How `SecurityModule` learns whether the application was created with
 * `rawBody: true`, without a public member on `BunHttpAdapter`: the adapter
 * answers under this symbol. Not exported from any entry.
 */

/** `true` once a body parser was registered with `rawBody`. */
export const RAW_BODY_ON: unique symbol = Symbol.for(
  "@bunnery/nest:raw-body-on",
);

/** Whether `adapter` is a `BunHttpAdapter` of an application created with `rawBody: true`. */
export function rawBodyOn(adapter: object | undefined): boolean {
  return adapter !== undefined && Reflect.get(adapter, RAW_BODY_ON) === true;
}
