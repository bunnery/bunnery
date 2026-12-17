/**
 * `new Response(asyncIterable).body` read from JavaScript takes chunk after
 * chunk from the iterable, whether or not its reader asks for more, and goes
 * on after the reader cancels.
 *
 *   bun docs/bun-bugs/async-iterable-body-no-backpressure.ts
 *
 * Reads one chunk of an endless source, waits, cancels, and prints how many
 * chunks the source was asked for: an async generator's, then the same one
 * behind a `ReadableStream` with `pull` (the control). Each source ends after
 * 10,000 chunks of 1 KiB, so a run takes about 10 MB at most. Exits 1 while
 * the bug is present (so it can gate a workaround removal), 0 once the
 * generator waits for its reader.
 */
import process from "node:process";

/** Where a source gives up being endless. */
const LIMIT = 10_000;

const chunk = new Uint8Array(1024);

/** What became of one source. */
interface Outcome {
  /** How many chunks it was asked for. */
  reads: number;
  /** Whether it was told its reader left before it ran out. */
  returned: boolean;
}

/** The source, recording into `outcome`. */
async function* endless(outcome: Outcome): AsyncGenerator<Uint8Array> {
  try {
    while (outcome.reads < LIMIT) {
      outcome.reads++;
      yield chunk;
    }
  } finally {
    outcome.returned = outcome.reads < LIMIT;
  }
}

/** `source`, read only when the stream's reader asks. */
function pulled(source: AsyncGenerator<Uint8Array>): ReadableStream {
  return new ReadableStream({
    async pull(controller) {
      const next = await source.next();
      if (next.done) {
        controller.close();
      } else {
        controller.enqueue(next.value);
      }
    },
    async cancel() {
      await source.return(undefined);
    },
  });
}

/** Reads one chunk of the body `make` builds, waits, then cancels. */
async function readOne(
  name: string,
  make: (source: AsyncGenerator<Uint8Array>) => unknown,
): Promise<Outcome> {
  const outcome: Outcome = { reads: 0, returned: false };
  const response = new Response(make(endless(outcome)) as ReadableStream);
  const reader = response.body!.getReader();
  await reader.read();
  await Bun.sleep(100);
  const idle = outcome.reads;
  await reader.cancel();
  await Bun.sleep(100);
  console.log(
    `${name.padEnd(28)} read ${idle} chunks for one, ${outcome.reads} after cancel(); return() ${outcome.returned ? "called" : "not called"}`,
  );
  return outcome;
}

console.log(`Bun ${Bun.version} (${Bun.revision})`);
const generator = await readOne("an async generator", (source) => source);
await readOne("a pull stream (control)", pulled);

const present = generator.reads >= LIMIT;
console.log(present ? "BUG PRESENT" : "fixed");
process.exit(present ? 1 : 0);
