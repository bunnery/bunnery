/**
 * The step-up notice (`components/StepUpNotice.tsx`): what it says while
 * the confirmation window is open, and when it was blocked, closed early or
 * refused; opening it again from the notice retries the action once on the
 * page's ok, and cancelling fails the action with an error naming no URL.
 * Rendered alone over a fake window (the publish flow covers it in the app).
 */
import { afterEach, describe, expect, it } from "bun:test";
import { ApiError } from "../../../app/security/api/errors";
import { StepUpNotice } from "../../../app/security/components/StepUpNotice";
import { stepUpPrompt, withStepUp } from "../../../app/security/stepUp";
import { expectAbsent, expectUndefined } from "../../harness/assert";
import { act, fireEvent, LOADED, page, render, setupDom } from "./dom";
import { fakeWindow } from "./stepUpWindow";

setupDom();

afterEach(() => {
  act(() => stepUpPrompt()?.cancel());
});

/** An action that wants a step-up the first time, then answers "done". */
function steppedAction() {
  let calls = 0;
  const action = async () => {
    calls++;
    if (calls === 1)
      throw new ApiError({
        status: 401,
        code: "step_up_required",
        title: "Step-up required",
        context: { stepUpUrl: "/auth/step-up?for=ban" },
      });
    return "done";
  };
  return { action, calls: () => calls };
}

/** Starts a stepped-up action over `fake` with the notice rendered. */
function start(fake: ReturnType<typeof fakeWindow>) {
  render(<StepUpNotice />);
  const stepped = steppedAction();
  const result = withStepUp(stepped.action, fake.win);
  return { ...stepped, result };
}

/** The notice's line, once it says `text`. */
async function notice(text: string): Promise<HTMLElement> {
  const line = await page().findByTestId("step-up-notice", {}, LOADED);
  await page().findByText(text, {}, LOADED);
  return line;
}

describe("StepUpNotice", () => {
  it("renders nothing with no step-up", () => {
    render(<StepUpNotice />);
    expectAbsent(page().queryByTestId("step-up-notice"), "the notice");
  });

  it("while the window is open, says to confirm there; Reopen opens it again, and the page's ok retries once", async () => {
    const fake = fakeWindow();
    const { result, calls } = start(fake);
    const line = await notice("Confirm it's you in the window that opened.");
    expect(line.dataset.phase).toBe("waiting");
    expect(page().getByRole("dialog").textContent).toContain(
      "Confirm it's you",
    );
    fireEvent.click(page().getByRole("button", { name: "Reopen the window" }));
    expect(fake.opened.length).toBe(2);
    await act(async () => fake.signal(true));
    expect(await result).toBe("done");
    expect(calls()).toBe(2);
    expectAbsent(page().queryByTestId("step-up-notice"), "the notice");
  });

  it("a window closed early is said so, as an alert; reopening it from the notice and confirming retries once", async () => {
    const fake = fakeWindow();
    const { result, calls } = start(fake);
    await notice("Confirm it's you in the window that opened.");
    fake.closePopup();
    const line = await notice(
      "The confirmation window was closed before you confirmed.",
    );
    expect(line.dataset.phase).toBe("closed");
    expect(page().getByRole("alertdialog")).toBeTruthy();
    expect(calls()).toBe(1);
    fireEvent.click(page().getByRole("button", { name: "Reopen the window" }));
    expect(fake.opened.length).toBe(2);
    await notice("Confirm it's you in the window that opened.");
    await act(async () => fake.signal(true));
    expect(await result).toBe("done");
    expect(calls()).toBe(2);
  });

  it("a blocked window says to allow pop-ups and offers to open it; Cancel fails the action without naming the URL", async () => {
    const fake = fakeWindow({ blocked: true });
    const { result, calls } = start(fake);
    await notice(
      "Your browser blocked the confirmation window. Allow pop-ups for this site, or open it yourself.",
    );
    expect(
      page().getByRole("button", { name: "Open confirmation window" }),
    ).toBeTruthy();
    fireEvent.click(page().getByRole("button", { name: "Cancel" }));
    const error = (await result.catch(
      (failure: unknown) => failure,
    )) as ApiError;
    expect(error.title).toBe("Not confirmed");
    expectUndefined(error.stepUpUrl, "the step-up URL");
    expect(calls()).toBe(1);
    expectAbsent(page().queryByTestId("step-up-notice"), "the notice");
    expect(document.body.textContent ?? "").not.toContain("/auth/step-up");
  });

  it("a refused confirmation says it didn't go through; Try again opens the window again", async () => {
    const fake = fakeWindow();
    const { result } = start(fake);
    await notice("Confirm it's you in the window that opened.");
    await act(async () => fake.signal(false));
    const line = await notice(
      "That confirmation didn't go through. Try again.",
    );
    expect(line.dataset.phase).toBe("refused");
    fireEvent.click(page().getByRole("button", { name: "Try again" }));
    expect(fake.opened.length).toBe(2);
    await act(async () => fake.signal(true));
    expect(await result).toBe("done");
  });

  it("Escape cancels", async () => {
    const fake = fakeWindow();
    const { result } = start(fake);
    await notice("Confirm it's you in the window that opened.");
    fireEvent.keyDown(page().getByRole("dialog"), { key: "Escape" });
    expect(
      ((await result.catch((failure: unknown) => failure)) as ApiError).title,
    ).toBe("Not confirmed");
    expect(fake.state.closes).toBe(1);
  });
});
