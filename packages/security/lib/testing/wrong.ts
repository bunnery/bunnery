/**
 * The conformance kits' deliberately wrong inputs: a value the store's
 * types forbid, passed where they forbid it, so the kit can check that the
 * store refuses it at run time too.
 */

/**
 * `value`, typed as whatever the call it is passed to expects (`T`, from
 * the call's context): a wrong input the store must refuse.
 */
export function wrongInput<T, TValue>(value: TValue): T {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a conformance kit's deliberately wrong input: the store must refuse what its types forbid
  return value as TValue & T;
}
