#!/usr/bin/env bun
import type { ChildToParent } from "../protocol";
import {
  CLOSE_EXIT_CODE,
  isMainThreadStart,
  readParentToChild,
} from "../protocol";
import process from "node:process";
import { runChildProtocol } from "./child-runtime";
import { dieWithParent } from "./parentDeath";

/**
 * Entry point for `executionMode: "child-process"`.
 *
 * The child is this file, not the handler: it owns the protocol, so a
 * handler file stays an ordinary module that default-exports a function and
 * can be imported and tested directly.
 *
 * When its run starts, before the handler is imported, it ties itself to a
 * parent that started it from its main thread: on Linux the kernel then
 * kills it when the parent dies (see `dieWithParent`), and a parent already
 * gone by then ends it here.
 */

/** The parent's pid as this child started, before anything can reparent it. */
const parent = process.ppid;

runChildProtocol({
  send: (message: ChildToParent) => {
    process.send?.(message);
  },
  onMessage: (listener) => {
    process.on("message", (message) => {
      const read = readParentToChild(message);
      if (
        read?.t === "start" &&
        isMainThreadStart(message) &&
        dieWithParent(parent) === "parent-gone"
      ) {
        process.exit(CLOSE_EXIT_CODE);
      }
      if (read) {
        listener(read);
      }
    });
  },
  disconnect: () => {
    process.disconnect?.();
  },
  onDisconnect: (listener) => {
    process.on("disconnect", listener);
  },
  exit: (code: number) => {
    process.exit(code);
  },
});
