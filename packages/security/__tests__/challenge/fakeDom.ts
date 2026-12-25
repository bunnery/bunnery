/**
 * The little of a page the CAPTCHA widgets touch, faked: a document whose
 * `<head>` records the scripts added to it, elements, inputs and a form
 * with submit listeners. Installed on `globalThis` for one test and taken
 * off after it, so no other file sees a `document`.
 */

/** A fake element. */
export class FakeElement {
  /** Its children, in order. */
  readonly children: FakeElement[] = [];
  /** Its parent, once added. */
  parent: FakeElement | undefined;
  /** Its attributes, as set by property. */
  [key: string]: unknown;

  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDocument,
  ) {}

  appendChild(node: FakeElement): FakeElement {
    node.parent = this;
    this.children.push(node);
    return node;
  }

  remove(): void {
    if (this.parent === undefined) return;
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parent = undefined;
  }

  replaceChildren(): void {
    for (const child of [...this.children]) child.remove();
  }

  /** Every element under it, depth first. */
  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

/** A submit listener. */
type Listener = (event: {
  preventDefault: () => void;
  submitter: FakeElement | null;
}) => void;

/** A fake form: its submit listeners, and what each submission sent. */
export class FakeForm extends FakeElement {
  /** The listeners. */
  readonly listeners: Listener[] = [];
  /** What each submission that was not stopped sent, by field. */
  readonly sent: Record<string, string>[] = [];

  constructor(ownerDocument: FakeDocument) {
    super("form", ownerDocument);
  }

  /** Its fields, by name, as `form.elements.namedItem` finds them. */
  get elements() {
    return {
      namedItem: (name: string) =>
        this.descendants().find((element) => element.name === name) ?? null,
    };
  }

  addEventListener(_type: "submit", listener: Listener): void {
    this.listeners.push(listener);
  }

  removeEventListener(_type: "submit", listener: Listener): void {
    const index = this.listeners.indexOf(listener);
    if (index !== -1) this.listeners.splice(index, 1);
  }

  /** Submits it as a person would: the listeners, then the data unless stopped. */
  requestSubmit(submitter: FakeElement | null = null): void {
    let stopped = false;
    for (const listener of [...this.listeners]) {
      listener({ preventDefault: () => (stopped = true), submitter });
    }
    if (stopped) return;
    const data: Record<string, string> = {};
    for (const element of this.descendants()) {
      if (typeof element.name === "string")
        data[element.name] = String(element.value ?? "");
    }
    this.sent.push(data);
  }
}

/** A fake document. */
export class FakeDocument {
  readonly documentElement = new FakeElement("html", this);
  readonly head = this.documentElement.appendChild(
    new FakeElement("head", this),
  );
  readonly body = this.documentElement.appendChild(
    new FakeElement("body", this),
  );

  createElement(tag: string): FakeElement {
    return tag === "form" ? new FakeForm(this) : new FakeElement(tag, this);
  }

  /** The scripts added to the `<head>`. */
  scripts(): FakeElement[] {
    return this.head.children.filter((child) => child.tagName === "script");
  }
}

/** The globals a test sets, taken off again by {@link uninstall}. */
const GLOBALS = ["document", "turnstile", "hcaptcha", "grecaptcha"];

/** Puts a fresh fake document on `globalThis`; returns it. */
export function install(): FakeDocument {
  const page = new FakeDocument();
  (globalThis as Record<string, unknown>).document = page;
  return page;
}

/** Takes the fake page and every provider global off `globalThis`. */
export function uninstall(): void {
  const global = globalThis as Record<string, unknown>;
  for (const name of GLOBALS) delete global[name];
  for (const name of Object.keys(global)) {
    if (name.startsWith("bunSecurityCaptchaLoaded")) delete global[name];
  }
}

/** Runs the `onload` callback a script's URL names, as the provider's script does once it has run. */
export function loaded(script: FakeElement): void {
  const name = new URL(String(script.src)).searchParams.get("onload");
  if (name === null) throw new Error(`no onload in ${String(script.src)}`);
  const callback = (globalThis as Record<string, unknown>)[name];
  if (typeof callback !== "function") throw new Error(`no ${name} callback`);
  (callback as () => void)();
}

/** A fake hosted widget API (`turnstile`, `hcaptcha`, `grecaptcha` v2), recording its calls. */
export function fakeApi() {
  const widgets: {
    element: unknown;
    params: Record<string, unknown>;
  }[] = [];
  const calls: string[] = [];
  const api = {
    render: (element: unknown, params: Record<string, unknown>) => {
      widgets.push({ element, params });
      calls.push(`render ${widgets.length - 1}`);
      return widgets.length - 1;
    },
    reset: (id?: unknown) => calls.push(`reset ${String(id)}`),
    remove: (id?: unknown) => calls.push(`remove ${String(id)}`),
    execute: (id?: unknown) => calls.push(`execute ${String(id)}`),
  };
  /** Calls widget `index`'s callback, as the provider does. */
  const fire = (
    index: number,
    callback: "callback" | "expired-callback" | "error-callback",
    ...args: unknown[]
  ): unknown =>
    (widgets[index]?.params[callback] as (...a: unknown[]) => unknown)(...args);
  return { api, widgets, calls, fire };
}
