/**
 * The little of the DOM the CAPTCHA widgets use, typed here: the package is
 * checked without the DOM's types, and its declarations must not need them.
 * A page's own elements satisfy these shapes.
 */

/**
 * An element of the page: `HTMLElement` where the DOM's types are loaded
 * (a browser app's), any object otherwise.
 */
export type PageElement = typeof globalThis extends {
  HTMLElement: { prototype: infer E };
}
  ? E
  : object;

/**
 * A form of the page: `HTMLFormElement` where the DOM's types are loaded,
 * any object otherwise.
 */
export type PageForm = typeof globalThis extends {
  HTMLFormElement: { prototype: infer F };
}
  ? F
  : object;

/** The members of an element the widgets use. */
export interface DomElement {
  /** The document it belongs to. */
  readonly ownerDocument: DomDocument;
  /** Adds a child at the end. */
  appendChild: (node: DomElement) => void;
  /** Removes it from the page. */
  remove: () => void;
  /** Removes every child. */
  replaceChildren: () => void;
}

/** The members of an `<input>` the widgets use. */
export interface DomInput extends DomElement {
  /** `hidden`. */
  type: string;
  /** Its field name. */
  name: string;
  /** Its value. */
  value: string;
}

/** The members of a `<script>` the widgets use. */
export interface DomScript extends DomElement {
  /** Its URL. */
  src: string;
  /** Its CSP nonce. */
  nonce: string;
  /** Loads without blocking the page. */
  async: boolean;
  /** Called when it fails to load. */
  onerror: (() => void) | null;
}

/** A submit event, as a form's listener gets it. */
export interface DomSubmitEvent {
  /** Stops the submission. */
  preventDefault: () => void;
  /** The button that submitted, if any. */
  readonly submitter?: DomElement | null;
}

/** A form's field as `elements.namedItem()` answers it: an element, or a list of several. */
export interface DomField {
  /** Its value, for an `<input>` or a list of radio buttons. */
  readonly value?: string;
}

/** The members of a `<form>` the widgets use. */
export interface DomForm extends DomElement {
  /** Its fields, by name. */
  readonly elements: {
    /** The field named `name` (an `<input>`, a list of several), or `null`. */
    namedItem: (name: string) => DomField | null;
  };
  /** Listens for its submit event. */
  addEventListener: (
    type: "submit",
    listener: (event: DomSubmitEvent) => void,
  ) => void;
  /** Stops listening. */
  removeEventListener: (
    type: "submit",
    listener: (event: DomSubmitEvent) => void,
  ) => void;
  /** Submits it as a person would, through its submit listeners. */
  requestSubmit: (submitter?: DomElement | null) => void;
}

/** The members of the document the widgets use. */
export interface DomDocument {
  /** Makes an element. */
  createElement: (tag: string) => DomElement;
  /** The `<head>`, where scripts go. */
  readonly head: DomElement | null;
  /** The root element, when there is no `<head>`. */
  readonly documentElement: DomElement;
}

// The DOM's boundary. Each helper below types what the page or a hosted
// widget's script gives: this entry is checked without the DOM's types, so
// TypeScript cannot see that a page's own elements, and a provider's
// documented API, have these shapes. Nothing else in the widgets casts.

/** The members of `form` the widgets use. */
export function domForm(form: PageForm): DomForm {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the page's DOM and a hosted widget's global, typed here without the DOM's types: a page's own elements, and the provider's documented API, satisfy these shapes
  return form as DomForm & PageForm;
}

/** The members of `element` the widgets use. */
export function domElement(element: PageElement): DomElement {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the page's DOM and a hosted widget's global, typed here without the DOM's types: a page's own elements, and the provider's documented API, satisfy these shapes
  return element as DomElement & PageElement;
}

/** `element` as the page's own type, for a widget's `render`. */
export function pageElement(element: DomElement): PageElement {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the page's DOM and a hosted widget's global, typed here without the DOM's types: a page's own elements, and the provider's documented API, satisfy these shapes
  return element as DomElement & PageElement;
}

/** A new `tag` element of `page`, with the members of `T` (`<script>`: {@link DomScript}, `<input>`: {@link DomInput}). */
export function created<T extends DomElement>(
  page: DomDocument,
  tag: "script" | "input",
): T {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the page's DOM and a hosted widget's global, typed here without the DOM's types: a page's own elements, and the provider's documented API, satisfy these shapes
  return page.createElement(tag) as T;
}

/** The field `name` of `form` as an `<input>`, or `null`. */
export function formInput(form: DomForm, name: string): DomInput | null {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the page's DOM and a hosted widget's global, typed here without the DOM's types: a page's own elements, and the provider's documented API, satisfy these shapes
  return form.elements.namedItem(name) as DomInput | null;
}

/** The page's global `name` (a hosted widget's API, `Worker`, `reportError`, `document`), as `T`; `undefined` where it is not defined. */
export function hostedGlobal<T>(name: string): T | undefined {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the page's DOM and a hosted widget's global, typed here without the DOM's types: a page's own elements, and the provider's documented API, satisfy these shapes
  return (globalThis as typeof globalThis & Partial<Record<string, T>>)[name];
}

/** Sets the page's global `name` (a script's `onload` callback), or removes it with `undefined`. */
export function setGlobal(name: string, value: (() => void) | undefined): void {
  if (value === undefined) Reflect.deleteProperty(globalThis, name);
  else Reflect.set(globalThis, name, value);
}

/** The page's document; a `TypeError` where there is none (a server). */
export function pageDocument(caller: string): DomDocument {
  const page = hostedGlobal<DomDocument | null>("document");
  if (page === undefined || page === null) {
    throw new TypeError(`${caller} needs a page: there is no document here`);
  }
  return page;
}
