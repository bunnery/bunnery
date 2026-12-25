/**
 * Bun's types (`AbortSignal`, `ReadableStream`, `TextEncoder`, WebCrypto,
 * `bun:test` for the test helpers) for the declaration build, whose shared
 * `tsconfig.build.json` names no types. Nothing imports this file, so it
 * reaches no consumer's program: a browser has these types in its DOM lib,
 * and a server in Bun's.
 */
/// <reference types="bun" />
