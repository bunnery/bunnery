/**
 * Bun's types for the declaration build, whose shared `tsconfig.build.json`
 * names no types: the command is Bun-only (it reads and writes files and
 * runs `bun install` and `git`). Nothing imports this file, and TypeScript
 * keeps a `types` reference out of emitted declarations, so no consumer's
 * program is given Bun's types by it.
 */
/// <reference types="bun" />
