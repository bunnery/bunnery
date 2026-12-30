import type { ChildToParent } from "../protocol";
import { readParentToChild } from "../protocol";
import { runChildProtocol } from "./child-runtime";

/**
 * Entry point for `executionMode: "worker-thread"`.
 *
 * Same protocol as the spawned child, over `postMessage` instead of IPC. A
 * worker cannot exit itself with a code, so `exit` is deliberately absent:
 * the parent's `terminate()` is what ends it.
 */

declare const self: {
  postMessage: (message: ChildToParent) => void;
  onmessage: ((event: MessageEvent) => void) | null;
};

runChildProtocol({
  send: (message: ChildToParent) => {
    self.postMessage(message);
  },
  onMessage: (listener) => {
    const previous = self.onmessage;
    self.onmessage = (event: MessageEvent) => {
      previous?.(event);
      const read = readParentToChild(event.data);
      if (read) {
        listener(read);
      }
    };
  },
});
