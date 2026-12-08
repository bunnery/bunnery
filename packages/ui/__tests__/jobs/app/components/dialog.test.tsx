import { describe, expect, it, mock } from "bun:test";
import { useState } from "react";
import { ApiError } from "../../../../app/jobs/api/errors";
import { ConfirmDialog } from "../../../../app/jobs/components/ConfirmDialog";
import { Dialog, DialogPresence } from "../../../../app/kit/components/Dialog";
import { DIALOG_EXIT_CAP_MS } from "../../../../app/kit/components/dialogTiming";
import { expectAbsent } from "../../../harness/assert";
import { act, fireEvent, page, render, setupDom, waitFor } from "../dom";

setupDom();

/** A button that opens a dialog with two inputs and a footer button. */
function Harness({
  closeOnEscape,
  closeOnBackdrop,
}: {
  /** Passed through. */
  closeOnEscape?: boolean;
  /** Passed through. */
  closeOnBackdrop?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
      >
        Open
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Edit limits"
        description="Changes apply to every worker."
        closeOnEscape={closeOnEscape}
        closeOnBackdrop={closeOnBackdrop}
        footer={
          <button
            type="button"
            onClick={() => setOpen(false)}
          >
            Save
          </button>
        }
      >
        <input aria-label="First" />
        <input aria-label="Second" />
      </Dialog>
    </>
  );
}

/** Opens the harness dialog from its button, which then has focus. */
function openHarness(props: Parameters<typeof Harness>[0] = {}) {
  render(<Harness {...props} />);
  const opener = page().getByRole("button", { name: "Open" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

/**
 * Makes every dialog report one running transition, which ends when the
 * returned `end` is called (happy-dom runs no CSS, so it never reports
 * one itself); `restore` puts `getAnimations` back.
 */
function holdTransitions() {
  const proto = HTMLElement.prototype as unknown as {
    getAnimations?: () => unknown[];
  };
  let end = () => {};
  const finished = new Promise<void>((resolve) => {
    end = resolve;
  });
  proto.getAnimations = function (this: Element) {
    return this.tagName === "DIALOG" ? [{ finished }] : [];
  };
  return {
    end: () => act(async () => end()),
    restore: () => {
      delete proto.getAnimations;
    },
  };
}
describe("Dialog", () => {
  it("is a modal labelled by its title and described by its description", () => {
    openHarness();
    const dialog = page().getByRole("dialog", { name: "Edit limits" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const describedBy = dialog.getAttribute("aria-describedby")!;
    expect(document.getElementById(describedBy)!.textContent).toBe(
      "Changes apply to every worker.",
    );
    expect((dialog as HTMLDialogElement).open).toBe(true);
  });

  it("focuses the first body control on open", () => {
    openHarness();
    expect(document.activeElement).toBe(page().getByLabelText("First"));
  });

  it("traps Tab and Shift+Tab inside", () => {
    openHarness();
    const dialog = page().getByRole("dialog");
    const close = page().getByRole("button", { name: "Close" });
    const save = page().getByRole("button", { name: "Save" });
    // DOM order: Close (header), First, Second, Save (footer).
    save.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(save);
    // In the middle, Tab is left to the browser.
    page().getByLabelText("First").focus();
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    page().getByLabelText("First").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("closes on Escape and restores focus to the opener", () => {
    const opener = openHarness();
    fireEvent.keyDown(page().getByRole("dialog"), { key: "Escape" });
    expectAbsent(page().queryByRole("dialog"));
    expect(document.activeElement).toBe(opener);
  });

  it("closes on a backdrop click but not a click inside", () => {
    openHarness();
    fireEvent.click(page().getByLabelText("First"));
    expect(page().queryByRole("dialog")).not.toBeNull();
    fireEvent.click(page().getByRole("dialog"));
    expectAbsent(page().queryByRole("dialog"));
  });

  it("can refuse Escape and the backdrop", () => {
    openHarness({ closeOnEscape: false, closeOnBackdrop: false });
    const dialog = page().getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(dialog);
    expect(page().queryByRole("dialog")).not.toBeNull();
    fireEvent.click(page().getByRole("button", { name: "Close" }));
    expectAbsent(page().queryByRole("dialog"));
  });

  it("stays drawn while its closing transition runs: closed, inert and focus back at once, then leaves", async () => {
    const held = holdTransitions();
    try {
      const opener = openHarness();
      const dialog = page().getByRole("dialog") as HTMLDialogElement;
      fireEvent.keyDown(dialog, { key: "Escape" });
      // Leaving: still in the document, no longer open or modal, not
      // reachable, and focus is back on the opener without waiting.
      expect(dialog.isConnected).toBe(true);
      expect(dialog.open).toBe(false);
      expect(dialog.dataset.state).toBe("closing");
      expect(dialog.inert).toBe(true);
      expect(document.activeElement).toBe(opener);
      // A key or a click on the leaving dialog does nothing.
      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(dialog.isConnected).toBe(true);
      await held.end();
      expect(dialog.isConnected).toBe(false);
      expectAbsent(page().queryByRole("dialog"));
    } finally {
      held.restore();
    }
  });

  it("leaves after the cap when its transition never ends", async () => {
    const proto = HTMLElement.prototype as unknown as {
      getAnimations?: () => unknown[];
    };
    proto.getAnimations = function (this: Element) {
      return this.tagName === "DIALOG"
        ? [{ finished: new Promise(() => {}) }]
        : [];
    };
    try {
      openHarness();
      const dialog = page().getByRole("dialog");
      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(dialog.isConnected).toBe(true);
      await waitFor(() => expect(dialog.isConnected).toBe(false), {
        timeout: DIALOG_EXIT_CAP_MS + 500,
      });
    } finally {
      delete proto.getAnimations;
    }
  });

  it("opened again while leaving, starts afresh: a new, open element with its content reset", async () => {
    const held = holdTransitions();
    try {
      openHarness();
      const first = page().getByRole("dialog") as HTMLDialogElement;
      fireEvent.change(page().getByLabelText("First"), {
        target: { value: "typed" },
      });
      fireEvent.keyDown(first, { key: "Escape" });
      expect(first.isConnected).toBe(true);
      fireEvent.click(
        page().getByRole("button", { name: "Open", hidden: true }),
      );
      const second = page().getByRole("dialog") as HTMLDialogElement;
      expect(second).not.toBe(first);
      expect(first.isConnected).toBe(false);
      expect(second.open).toBe(true);
      expect(second.dataset.state).toBe("open");
      expect((page().getByLabelText("First") as HTMLInputElement).value).toBe(
        "",
      );
      await held.end();
      expect(second.isConnected).toBe(true);
    } finally {
      held.restore();
    }
  });
});

describe("DialogPresence", () => {
  /** A dialog with state of its own, mounted afresh on each opening. */
  function Inner({ onClose }: { onClose: () => void }) {
    const [text, setText] = useState("");
    return (
      <Dialog
        open
        onClose={onClose}
        title="Rename"
      >
        <label>
          Name
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
      </Dialog>
    );
  }

  /** `presence`: the wrapper keeps it while it leaves; otherwise it unmounts it (the old pattern). */
  function Wrapper({
    presence,
    nested = false,
  }: {
    presence: boolean;
    nested?: boolean;
  }) {
    const [open, setOpen] = useState(false);
    const inner = <Inner onClose={() => setOpen(false)} />;
    return (
      <>
        <button
          type="button"
          onClick={() => setOpen(true)}
        >
          Open
        </button>
        {presence ? (
          <DialogPresence open={open}>
            {nested ? <DialogPresence open>{inner}</DialogPresence> : inner}
          </DialogPresence>
        ) : open ? (
          inner
        ) : null}
      </>
    );
  }

  for (const nested of [false, true]) {
    it(`keeps a wrapper's content until its Dialog has left, and mounts it afresh on the next opening${nested ? " (a presence inside a presence)" : ""}`, async () => {
      const held = holdTransitions();
      try {
        render(
          <Wrapper
            presence
            nested={nested}
          />,
        );
        fireEvent.click(page().getByRole("button", { name: "Open" }));
        fireEvent.change(page().getByLabelText("Name"), {
          target: { value: "typed" },
        });
        const dialog = page().getByRole("dialog") as HTMLDialogElement;
        fireEvent.keyDown(dialog, { key: "Escape" });
        expect(dialog.isConnected).toBe(true);
        expect(dialog.open).toBe(false);
        expect(dialog.dataset.state).toBe("closing");
        await held.end();
        expect(dialog.isConnected).toBe(false);
        fireEvent.click(page().getByRole("button", { name: "Open" }));
        expect((page().getByLabelText("Name") as HTMLInputElement).value).toBe(
          "",
        );
      } finally {
        held.restore();
      }
    });
  }

  it("negative control: the wrapper that unmounts its content cuts the transition", () => {
    const held = holdTransitions();
    try {
      render(<Wrapper presence={false} />);
      fireEvent.click(page().getByRole("button", { name: "Open" }));
      const dialog = page().getByRole("dialog");
      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(dialog.isConnected).toBe(false);
    } finally {
      held.restore();
    }
  });
});

describe("ConfirmDialog", () => {
  it("leaves with its transition, its content kept until then", async () => {
    const held = holdTransitions();
    try {
      function Confirming() {
        const [open, setOpen] = useState(true);
        return (
          <ConfirmDialog
            open={open}
            onClose={() => setOpen(false)}
            title="Delete it"
            confirmLabel="Delete"
            onConfirm={() => {}}
          />
        );
      }
      render(<Confirming />);
      const dialog = page().getByRole("dialog") as HTMLDialogElement;
      fireEvent.click(page().getByRole("button", { name: "Cancel" }));
      expect(dialog.isConnected).toBe(true);
      expect(dialog.dataset.state).toBe("closing");
      await held.end();
      expect(dialog.isConnected).toBe(false);
    } finally {
      held.restore();
    }
  });

  it("keeps Confirm disabled until the typed confirmation matches", async () => {
    const onConfirm = mock(() => {});
    const onClose = mock(() => {});
    render(
      <ConfirmDialog
        open
        onClose={onClose}
        title="Drain queue emails?"
        variant="danger"
        confirmLabel="Drain"
        confirmText="emails"
        onConfirm={onConfirm}
      />,
    );
    const dialog = page().getByRole("alertdialog", {
      name: "Drain queue emails?",
    });
    expect(dialog).toBeTruthy();
    const input = page().getByLabelText("Type emails to confirm");
    expect(document.activeElement).toBe(input);
    const drain = page().getByRole("button", { name: "Drain" });
    expect((drain as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "email" } });
    expect((drain as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "emails" } });
    expect((drain as HTMLButtonElement).disabled).toBe(false);
    expect(drain.className).toContain("btn-danger");
    await act(async () => {
      fireEvent.click(drain);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("shows a pending state for an async confirm, then closes", async () => {
    let resolve!: () => void;
    const onClose = mock(() => {});
    render(
      <ConfirmDialog
        open
        onClose={onClose}
        title="Pause queue?"
        confirmLabel="Pause"
        onConfirm={() =>
          new Promise<void>((done) => {
            resolve = done;
          })
        }
      />,
    );
    fireEvent.click(page().getByRole("button", { name: "Pause" }));
    const pending = await waitFor(() =>
      page().getByRole("button", { name: "Pause…" }),
    );
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    expect(pending.getAttribute("aria-busy")).toBe("true");
    const cancel = page().getByRole("button", { name: "Cancel" });
    expect((cancel as HTMLButtonElement).disabled).toBe(true);
    // Escape is ignored while pending.
    fireEvent.keyDown(page().getByRole("dialog"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => resolve());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("shows a failed confirm's ApiError inline and stays open", async () => {
    const onClose = mock(() => {});
    const onConfirm = mock(async () => {
      throw new ApiError({
        kind: "problem",
        status: 409,
        code: "JOB_ACTIVE",
        title: "Job is active",
        detail: "Job 42 is being processed.",
        context: { queue: "emails" },
      });
    });
    render(
      <ConfirmDialog
        open
        onClose={onClose}
        title="Remove job?"
        variant="danger"
        confirmLabel="Remove"
        onConfirm={onConfirm}
      />,
    );
    // A danger dialog without typed confirmation focuses Cancel first.
    expect(document.activeElement).toBe(
      page().getByRole("button", { name: "Cancel" }),
    );
    await act(async () => {
      fireEvent.click(page().getByRole("button", { name: "Remove" }));
    });
    const alert = await waitFor(() => page().getByRole("alert"));
    expect(alert.textContent).toContain("Job is active");
    expect(alert.textContent).toContain("JOB_ACTIVE");
    expect(alert.textContent).toContain("Job 42 is being processed.");
    expect(alert.textContent).toContain("queue=emails");
    expect(onClose).not.toHaveBeenCalled();
    // Retrying is possible: the button is enabled again.
    const remove = page().getByRole("button", { name: "Remove" });
    expect((remove as HTMLButtonElement).disabled).toBe(false);
  });

  it("submits on Enter in the typed confirmation", async () => {
    const onConfirm = mock(() => {});
    render(
      <ConfirmDialog
        open
        onClose={() => {}}
        title="Clean?"
        confirmText="q"
        onConfirm={onConfirm}
      />,
    );
    const input = page().getByLabelText("Type q to confirm");
    fireEvent.change(input, { target: { value: "q" } });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("renders nothing while closed", () => {
    render(
      <ConfirmDialog
        open={false}
        onClose={() => {}}
        title="Hidden"
        onConfirm={() => {}}
      />,
    );
    expectAbsent(page().queryByRole("dialog"));
  });
});
