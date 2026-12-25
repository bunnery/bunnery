/**
 * The kit's `CodeInput`: one labelled field (numeric, `one-time-code`,
 * `maxlength`), drawn as cells hidden from assistive technology; only digits
 * are kept from typing and pasting; `onComplete` fires once per full code;
 * the next cell is marked while focused; a new error shakes the row once,
 * and the same error again does not.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { useState } from "react";
import { act, cleanup, fireEvent, render, setupDom } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { CodeInput } = await import("../../../app/kit/components/CodeInput");
const { Field } = await import("../../../app/kit/components/Field");

afterEach(() => {
  cleanup();
});

/** A controlled code field, recording each completed code. */
function Harness(props: { error?: string; completed: string[] }) {
  const [value, setValue] = useState("");
  return (
    <Field
      label="Authenticator code"
      error={props.error}
    >
      <CodeInput
        value={value}
        onChange={setValue}
        error={props.error}
        onComplete={(code) => props.completed.push(code)}
      />
    </Field>
  );
}

/** The real input and the drawn cells. */
function parts(container: HTMLElement) {
  const input = container.querySelector("input")!;
  const cells = [...container.querySelectorAll(".code-input-cell")];
  return { input, cells };
}

describe("CodeInput", () => {
  it("is one labelled numeric field for one-time-code autofill, its cells hidden", () => {
    const { container, getByLabelText } = render(<Harness completed={[]} />);
    const input = getByLabelText(/Authenticator code/) as HTMLInputElement;
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(input.getAttribute("maxlength")).toBe("6");
    expect(input.getAttribute("placeholder")).toBe("123456");
    expect(container.querySelectorAll("input")).toHaveLength(1);
    const drawing = container.querySelector(".code-input-cells")!;
    expect(drawing.getAttribute("aria-hidden")).toBe("true");
    expect(parts(container).cells).toHaveLength(6);
  });

  it("keeps only digits from typing and pasting, and draws them in the cells", () => {
    const { container } = render(<Harness completed={[]} />);
    const { input } = parts(container);
    fireEvent.change(input, { target: { value: "1a2 3" } });
    expect(input.value).toBe("123");
    expect(parts(container).cells.map((cell) => cell.textContent)).toEqual([
      "1",
      "2",
      "3",
      "",
      "",
      "",
    ]);
    fireEvent.paste(input, {
      clipboardData: { getData: () => "Your code: 987 654 321" },
    });
    expect(input.value).toBe("987654");
  });

  it("calls onComplete once for each full code", () => {
    const completed: string[] = [];
    const { container } = render(<Harness completed={completed} />);
    const { input } = parts(container);
    fireEvent.change(input, { target: { value: "12345" } });
    expect(completed).toEqual([]);
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.change(input, { target: { value: "1234567" } });
    expect(completed).toEqual(["123456"]);
    fireEvent.change(input, { target: { value: "12345" } });
    fireEvent.change(input, { target: { value: "123456" } });
    expect(completed).toEqual(["123456", "123456"]);
  });

  it("marks the next cell while focused, and none when not", () => {
    const { container } = render(<Harness completed={[]} />);
    const { input } = parts(container);
    const active = () =>
      parts(container).cells.findIndex((cell) =>
        cell.hasAttribute("data-active"),
      );
    expect(active()).toBe(-1);
    fireEvent.focus(input);
    expect(active()).toBe(0);
    fireEvent.change(input, { target: { value: "12" } });
    expect(active()).toBe(2);
    fireEvent.change(input, { target: { value: "123456" } });
    expect(active()).toBe(5);
    fireEvent.blur(input);
    expect(active()).toBe(-1);
  });

  it("shakes once for each new error, not for the same one again", async () => {
    const { container, rerender } = render(<Harness completed={[]} />);
    const row = () =>
      container.querySelector(".code-input")!.getAttribute("data-shake");
    expect(row()).toBeNull();
    await act(async () => {
      rerender(
        <Harness
          completed={[]}
          error="That code didn't work. Check it and try again."
        />,
      );
    });
    const first = row();
    expect(first).not.toBeNull();
    await act(async () => {
      rerender(
        <Harness
          completed={[]}
          error="That code didn't work. Check it and try again."
        />,
      );
    });
    expect(row()).toBe(first);
    expect(parts(container).input.getAttribute("aria-invalid")).toBe("true");
    await act(async () => {
      rerender(
        <Harness
          completed={[]}
          error="That code has expired. Ask for a new one."
        />,
      );
    });
    expect(row()).not.toBe(first);
  });
});
