/**
 * `useCall` (`app/auth/useCall.ts`): a call runs on `run()` or at mount,
 * keeps its last answer while a new run is out, a newer run aborts the one
 * still out (whose answer is dropped), `retry` repeats the last arguments,
 * and unmounting aborts the call.
 */
import type { Call } from "../../../app/auth/useCall";
import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup, render, setupDom } from "./dom";

setupDom();

const { useCall } = await import("../../../app/auth/useCall");

afterEach(() => cleanup());

/** A call whose runs are settled by hand, recording each signal. */
function controlled() {
  const runs: {
    arg: string;
    signal: AbortSignal;
    resolve: (value: string) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const fn = (signal: AbortSignal, arg: string) =>
    new Promise<string>((resolve, reject) => {
      runs.push({ arg, signal, resolve, reject });
      signal.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  return { runs, fn };
}

/** Renders `useCall(fn, options)` and hands back its latest value. */
function mount(
  fn: (signal: AbortSignal, arg: string) => Promise<string>,
  immediate?: [string],
) {
  const latest: { call: Call<string, [string]> | null } = { call: null };
  function Probe() {
    latest.call = useCall(fn, immediate === undefined ? {} : { immediate });
    return null;
  }
  const view = render(<Probe />);
  return { latest, view };
}

describe("useCall", () => {
  it("runs on run(), and keeps the answer while a new run is out", async () => {
    const { runs, fn } = controlled();
    const { latest } = mount(fn);
    expect(latest.call!.state.status).toBe("idle");
    let answer: Promise<string | undefined>;
    await act(async () => {
      answer = latest.call!.run("a");
    });
    expect(latest.call!.state.status).toBe("running");
    await act(async () => runs[0].resolve("A"));
    expect(await answer!).toBe("A");
    expect(latest.call!.state).toEqual({ status: "done", data: "A" });
    await act(async () => {
      void latest.call!.run("b");
    });
    expect(latest.call!.state).toEqual({ status: "running", data: "A" });
  });

  it("aborts the run still out when a newer one starts, and drops its answer", async () => {
    const { runs, fn } = controlled();
    const { latest } = mount(fn);
    let first: Promise<string | undefined>;
    await act(async () => {
      first = latest.call!.run("a");
    });
    await act(async () => {
      void latest.call!.run("b");
    });
    expect(runs[0].signal.aborted).toBe(true);
    expect(await first!).toBeUndefined();
    await act(async () => runs[1].resolve("B"));
    expect(latest.call!.state).toEqual({ status: "done", data: "B" });
  });

  it("reports a failure, and retry repeats the last arguments", async () => {
    const { runs, fn } = controlled();
    const { latest } = mount(fn);
    await act(async () => {
      void latest.call!.run("a");
    });
    const failure = new TypeError("fetch failed");
    await act(async () => runs[0].reject(failure));
    expect(latest.call!.state).toEqual({ status: "failed", error: failure });
    await act(async () => {
      void latest.call!.retry();
    });
    expect(runs[1].arg).toBe("a");
  });

  it("runs at mount with immediate, and aborts on unmount", async () => {
    const { runs, fn } = controlled();
    const { latest, view } = mount(fn, ["now"]);
    expect(latest.call!.state.status).toBe("running");
    await act(async () => {});
    expect(runs.map((run) => run.arg)).toContain("now");
    view.unmount();
    expect(runs.at(-1)!.signal.aborted).toBe(true);
  });
});
