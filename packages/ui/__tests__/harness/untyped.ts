/**
 * A function as a JavaScript caller sees it: every argument any value. The
 * kit's readers are typed, and their run-time checks are for the callers
 * those types do not reach; a test that hands one what its types refuse
 * calls it through this view, with no cast.
 */

/**
 * `fn`, taking any arguments. A method's parameters are compared both ways,
 * so `fn` fits the method `call` without a cast; the view then passes the
 * arguments on as given.
 */
export function untyped<R>(
  fn: (...args: never[]) => R,
): (...args: unknown[]) => R {
  // eslint-disable-next-line @typescript-eslint/method-signature-style -- the method form is the point: its parameters are compared both ways, so fn fits without a cast
  const view: { call(...args: unknown[]): R } = { call: fn };
  return (...args) => view.call(...args);
}
