/**
 * What an error handler receives: whatever was thrown, a promise rejected
 * with, or passed to `next(x)`. Nothing names it more closely, since any
 * value can be thrown; the code that reads it narrows it first.
 *
 * @internal
 */
// eslint-disable-next-line no-restricted-syntax -- an error handler's input: whatever was thrown or passed to next(x), a caught value it narrows
export type Thrown = unknown;
