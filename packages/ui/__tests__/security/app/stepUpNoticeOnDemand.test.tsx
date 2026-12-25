/**
 * The step-up notice as the app mounts it (`components/StepUpNoticeOnDemand.tsx`):
 * its dialog's code loads on demand, yet it watches the prompt from the
 * first render, so a step-up whose window was blocked waits for the user
 * even before that code has arrived, and the dialog then shows and works as
 * `StepUpNotice` does (its own test covers every phase).
 */
import { afterEach, describe, expect, it } from "bun:test";
import { ApiError } from "../../../app/security/api/errors";
import { StepUpNoticeOnDemand } from "../../../app/security/components/StepUpNoticeOnDemand";
import { stepUpPrompt, withStepUp } from "../../../app/security/stepUp";
import { act, fireEvent, LOADED, page, render, setupDom } from "./dom";
import { fakeWindow } from "./stepUpWindow";

setupDom();

afterEach(() => {
  act(() => stepUpPrompt()?.cancel());
});

/** An action that wants a step-up, then answers "done". */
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

describe("StepUpNoticeOnDemand", () => {
  it("renders nothing with no step-up", async () => {
    render(<StepUpNoticeOnDemand />);
    expect(page().queryByTestId("step-up-notice"), "the notice").toBeNull();
    // Still nothing once its code has loaded.
    await act(async () => {
      await import("../../../app/security/components/StepUpNotice");
    });
    expect(page().queryByTestId("step-up-notice"), "the notice").toBeNull();
  });

  it("watches from the first render: a blocked window waits for the user, and the notice it loads offers to open it", async () => {
    render(<StepUpNoticeOnDemand />);
    const fake = fakeWindow({ blocked: true });
    const stepped = steppedAction();
    let settled = false;
    const result = withStepUp(stepped.action, fake.win).finally(() => {
      settled = true;
    });
    await page().findByText(
      "Your browser blocked the confirmation window. Allow pop-ups for this site, or open it yourself.",
      {},
      LOADED,
    );
    // With nobody watching, a blocked window would have failed the action at once.
    expect(stepUpPrompt()?.phase).toBe("blocked");
    expect(settled, "the action settled").toBe(false);
    fake.state.blocked = false;
    fireEvent.click(
      page().getByRole("button", { name: "Open confirmation window" }),
    );
    expect(fake.opened.length).toBe(2);
    await page().findByText(
      "Confirm it's you in the window that opened.",
      {},
      LOADED,
    );
    await act(async () => fake.signal(true));
    expect(await result).toBe("done");
    expect(stepped.calls()).toBe(2);
    expect(page().queryByTestId("step-up-notice"), "the notice").toBeNull();
  });

  it("Cancel fails the action with an error naming no URL", async () => {
    render(<StepUpNoticeOnDemand />);
    const fake = fakeWindow();
    const result = withStepUp(steppedAction().action, fake.win);
    await page().findByTestId("step-up-notice", {}, LOADED);
    fireEvent.click(page().getByRole("button", { name: "Cancel" }));
    const error = (await result.catch(
      (failure: unknown) => failure,
    )) as ApiError;
    expect(error.title).toBe("Not confirmed");
    expect(error.stepUpUrl, "the step-up URL").toBeUndefined();
    expect(page().queryByTestId("step-up-notice"), "the notice").toBeNull();
  });
});
