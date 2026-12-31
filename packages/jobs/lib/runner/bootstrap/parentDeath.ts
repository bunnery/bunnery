import process from "node:process";
import { dlopen, FFIType } from "bun:ffi";

/**
 * A child-process attempt's tie to the process that started it: on Linux the
 * child asks the kernel to kill it when its parent dies.
 *
 * The child already ends when it sees its channel to the parent close, but
 * only from its own event loop, which a handler that never yields (a
 * synchronous loop) keeps from running; and the parent's own escalation
 * timers die with the parent. So a parent killed while an attempt was
 * spinning left the child running, reparented, for good. With
 * `PR_SET_PDEATHSIG` set to `SIGKILL`, the kernel ends the child however
 * its parent ends, a `SIGKILL` included, whatever the child is doing.
 */

/** `prctl`'s option that sets the signal sent when the parent dies (`linux/prctl.h`). */
const PR_SET_PDEATHSIG = 1;

/** `SIGKILL`'s number on Linux. */
const SIGKILL = 9;

/** The C libraries tried, in order: glibc's, then musl's (Alpine). */
const LIBC_NAMES: readonly string[] = [
  "libc.so.6",
  `libc.musl-${process.arch === "arm64" ? "aarch64" : "x86_64"}.so.1`,
];

/** The two calls made, as `bun:ffi` declares them. */
const LIBC_SYMBOLS = {
  prctl: {
    args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64],
    returns: FFIType.i32,
  },
  getppid: { args: [], returns: FFIType.i32 },
} as const;

/**
 * What {@link dieWithParent} found: `armed`, the kernel will kill this
 * process when its parent dies; `parent-gone`, the parent died before it
 * could be armed, so this process must end now; `unavailable`, not Linux,
 * or no C library `bun:ffi` could open, and nothing changed.
 */
export type ParentDeath = "armed" | "parent-gone" | "unavailable";

/**
 * Asks the kernel to `SIGKILL` this process when its parent dies, on Linux;
 * a no-op elsewhere, or when `bun:ffi` cannot open the C library.
 *
 * `expected` is the parent's pid as read when this process started, and
 * `getppid()` is compared with it after the call: a parent that died before
 * the call has already reparented this process, and the signal would never
 * come, so that answers `parent-gone`.
 *
 * The signal follows the *thread* that started this process, not its
 * process: `Bun.spawn` forks from the JavaScript thread that calls it, so a
 * child started from a `Worker` would be killed when that `Worker` ends.
 * Call it only in a child its parent started from its main thread.
 */
export function dieWithParent(expected: number): ParentDeath {
  if (process.platform !== "linux") {
    return "unavailable";
  }
  for (const name of LIBC_NAMES) {
    let libc;
    try {
      libc = dlopen(name, LIBC_SYMBOLS);
    } catch {
      continue;
    }
    try {
      if (libc.symbols.prctl(PR_SET_PDEATHSIG, SIGKILL, 0, 0, 0) !== 0) {
        return "unavailable";
      }
      return libc.symbols.getppid() === expected ? "armed" : "parent-gone";
    } catch {
      return "unavailable";
    } finally {
      libc.close();
    }
  }
  return "unavailable";
}
