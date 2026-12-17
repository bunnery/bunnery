/**
 * Bun's types (`node:crypto`, WebCrypto, `Blob`) for the declaration build,
 * whose shared `tsconfig.build.json` names no types. Nothing imports this
 * file, so it reaches no consumer's program: the browser entry's
 * declarations need nothing of it, and a server already has these types.
 */
/// <reference types="bun" />
