/**
 * A value not yet checked: a declaration's member as the app wrote it,
 * before its reader checks it; a request's input (its query, body,
 * params, headers or cookies) before its schema validates it; or what a
 * handler answered or the wire
 * carried (parsed JSON, text, bytes, a `Blob`, a stream chunk), before its
 * response schema reads it. Nothing names its type until that check does.
 *
 * @internal
 */
// eslint-disable-next-line no-restricted-syntax -- a value not yet checked: a declaration's member before its reader checks it, a request's input or a response value before its schema checks it
export type Unchecked = unknown;
