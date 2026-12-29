/**
 * A failed submit moves focus to the form's first invalid field
 * (`app/kit/components/invalidSubmit.ts`, wired into every kit `Field`): the
 * field is the one a screen reader then reads, with its error, through
 * `aria-describedby`. A valid submit leaves focus where it is, a group's
 * first control takes focus, and a released watch does nothing more. The
 * negative control is the same form with fields that do not watch it
 * (`watch: false`, plain inputs): focus stays on the button.
 */
import type { FormEvent, ReactNode } from "react";
import { afterEach, describe, expect, it } from "bun:test";
import { useState } from "react";
import { act, cleanup, fireEvent, render, setupDom } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { Field } = await import("../../../app/kit/components/Field");
const { TextInput } = await import("../../../app/kit/components/inputs");
const { watchInvalidSubmit } =
  await import("../../../app/kit/components/invalidSubmit");

afterEach(() => {
  cleanup();
});

/** Waits for the check a submit queues (a timeout of 0). */
async function settled(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

/** A form of two required fields, checked on submit as a screen does. */
function TwoFields({
  watch = true,
  onValid,
}: {
  /** Whether the fields are the kit's (`true`) or plain inputs. */
  watch?: boolean;
  /** Called on a valid submit. */
  onValid?: () => void;
}): ReactNode {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = {
      ...(name === "" ? { name: "Enter a name, e.g. Ada" } : {}),
      ...(email === ""
        ? { email: "Enter an email, e.g. ada@example.com" }
        : {}),
    };
    setErrors(next);
    if (Object.keys(next).length === 0) onValid?.();
  };
  return (
    <form
      noValidate
      onSubmit={submit}
    >
      {watch ? (
        <>
          <Field
            label="Name"
            error={errors.name}
          >
            <TextInput
              value={name}
              placeholder="Ada"
              onChange={setName}
            />
          </Field>
          <Field
            label="Email"
            error={errors.email}
          >
            <TextInput
              value={email}
              placeholder="ada@example.com"
              onChange={setEmail}
            />
          </Field>
        </>
      ) : (
        <>
          <input
            aria-label="Name"
            aria-invalid={errors.name ? true : undefined}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <input
            aria-label="Email"
            aria-invalid={errors.email ? true : undefined}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </>
      )}
      <button type="submit">Save</button>
    </form>
  );
}

describe("a failed submit", () => {
  it("focuses the first invalid field, which its error describes", async () => {
    const view = render(<TwoFields />);
    const button = view.getByRole("button", { name: "Save" });
    button.focus();
    fireEvent.click(button);
    await settled();
    const name = view.getByLabelText("Name");
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    const described = (name.getAttribute("aria-describedby") ?? "").split(" ");
    const errorText = described
      .map((id) => document.getElementById(id)?.textContent)
      .join(" ");
    expect(errorText).toContain("Enter a name, e.g. Ada");
  });

  it("moves on to the next invalid field once the first is fixed", async () => {
    const view = render(<TwoFields />);
    fireEvent.change(view.getByLabelText("Name"), {
      target: { value: "Ada" },
    });
    const button = view.getByRole("button", { name: "Save" });
    button.focus();
    fireEvent.click(button);
    await settled();
    expect(document.activeElement).toBe(view.getByLabelText("Email"));
  });

  it("leaves focus alone on a valid submit", async () => {
    let saved = 0;
    const view = render(<TwoFields onValid={() => (saved += 1)} />);
    fireEvent.change(view.getByLabelText("Name"), {
      target: { value: "Ada" },
    });
    fireEvent.change(view.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    });
    const button = view.getByRole("button", { name: "Save" });
    button.focus();
    fireEvent.click(button);
    await settled();
    expect(saved).toBe(1);
    expect(document.activeElement).toBe(button);
  });

  it("does nothing without the kit's fields (the control)", async () => {
    const view = render(<TwoFields watch={false} />);
    const button = view.getByRole("button", { name: "Save" });
    button.focus();
    fireEvent.click(button);
    await settled();
    expect(view.getByLabelText("Name").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(button);
  });

  it("focuses a group's first control, and stops once released", async () => {
    const form = document.createElement("form");
    form.innerHTML =
      '<fieldset aria-invalid="true"><input id="a"><input id="b"></fieldset><button>Go</button>';
    form.addEventListener("submit", (event) => event.preventDefault());
    document.body.append(form);
    const releaseOne = watchInvalidSubmit(form);
    const releaseTwo = watchInvalidSubmit(form);
    const button = form.querySelector("button")!;
    button.focus();
    form.requestSubmit();
    await settled();
    expect(document.activeElement?.id).toBe("a");
    releaseOne();
    releaseTwo();
    releaseTwo();
    button.focus();
    form.requestSubmit();
    await settled();
    expect(document.activeElement, "no watcher left").toBe(button);
    form.remove();
  });
});
