/**
 * Timers that do not keep a Bun or Node process alive. Browser-safe: a
 * browser's timers are numbers, which have nothing to release. Nothing
 * runs at load.
 */

/**
 * Lets the process exit while `timer` waits, where the runtime's timers can
 * (Bun's and Node's `unref()`). Generic, since what `setTimeout` returns is
 * a number in the DOM's types and an object in Bun's.
 */
export function unrefTimer<TTimer>(timer: TTimer): void {
  if (
    typeof timer === "object" &&
    timer !== null &&
    "unref" in timer &&
    typeof timer.unref === "function"
  ) {
    Reflect.apply(timer.unref, timer, []);
  }
}
