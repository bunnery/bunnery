/**
 * The kit's sign-in controls: `PasswordInput` (hidden by default, a toggle
 * that says what it does and whether it is on, the right `autocomplete`),
 * `Divider` (a separator with its word) and `ProviderButton` ("Continue
 * with …", the last-used mark, a busy state that takes no click).
 */
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useState } from "react";
import { act, cleanup, fireEvent, render, setupDom } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { PasswordInput } =
  await import("../../../app/kit/components/PasswordInput");
const { Divider } = await import("../../../app/kit/components/Divider");
const { ProviderButton } =
  await import("../../../app/kit/components/ProviderButton");
const { Field } = await import("../../../app/kit/components/Field");

afterEach(() => {
  cleanup();
});

/** A controlled password field. */
function Password(props: {
  autoComplete?: "current-password" | "new-password";
}) {
  const [value, setValue] = useState("");
  return (
    <Field label="Password">
      <PasswordInput
        name="password"
        placeholder="Your password"
        value={value}
        onChange={setValue}
        {...props}
      />
    </Field>
  );
}

describe("PasswordInput", () => {
  it("starts hidden, labelled, with the current password's autocomplete", () => {
    const view = render(<Password />);
    const input = view.getByLabelText("Password") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.autocomplete).toBe("current-password");
    expect(input.placeholder).toBe("Your password");
    const toggle = view.getByRole("button", { name: "Show password" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.getAttribute("type")).toBe("button");
  });

  it("shows and hides the password, saying which it will do", async () => {
    const view = render(<Password />);
    const input = view.getByLabelText("Password") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "secret-password" } });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Show password" }));
    });
    expect(input.type).toBe("text");
    expect(input.value).toBe("secret-password");
    const hide = view.getByRole("button", { name: "Hide password" });
    expect(hide.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      fireEvent.click(hide);
    });
    expect(input.type).toBe("password");
  });

  it("takes a new password's autocomplete", () => {
    const view = render(<Password autoComplete="new-password" />);
    expect(
      (view.getByLabelText("Password") as HTMLInputElement).autocomplete,
    ).toBe("new-password");
  });
});

describe("Divider", () => {
  it('is a separator with its word, "or" by default', () => {
    const view = render(<Divider />);
    expect(view.getByRole("separator").textContent).toBe("or");
  });

  it("takes another word", () => {
    const view = render(<Divider label="or continue with" />);
    expect(view.getByRole("separator").textContent).toBe("or continue with");
  });
});

describe("ProviderButton", () => {
  it("says which provider, and marks the one used last", () => {
    const view = render(
      <ProviderButton
        provider="Example ID"
        lastUsed
      />,
    );
    const button = view.getByRole("button", {
      name: /Continue with Example ID/,
    });
    expect(button.textContent).toBe("Continue with Example IDLast used");
  });

  it("takes no click while busy, and says it is working", async () => {
    const onClick = mock(() => {});
    const view = render(
      <ProviderButton
        provider="Example ID"
        busy
        onClick={onClick}
      />,
    );
    const button = view.getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      fireEvent.click(button);
    });
    expect(onClick).not.toHaveBeenCalled();
  });
});
