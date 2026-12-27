// The frames one side of a WebSocket has received, read
// once, in order, as an async iterator.
export function inbox() {
  const items: Uint8Array[] = [];
  let wake = () => {};
  let ended = false;
  return {
    push(frame: Uint8Array) {
      items.push(frame);
      wake();
    },
    end() {
      ended = true;
      wake();
    },
    async *frames(): AsyncGenerator<Uint8Array> {
      for (;;) {
        const item = items.shift();
        if (item) yield item;
        else if (ended) return;
        else await new Promise<void>((done) => (wake = done));
      }
    },
  };
}
