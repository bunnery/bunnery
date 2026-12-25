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
  appendChild: (node: DomElement) => unknown;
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
  onerror: ((event: unknown) => void) | null;
}

/** A submit event, as a form's listener gets it. */
export interface DomSubmitEvent {
  /** Stops the submission. */
  preventDefault: () => void;
  /** The button that submitted, if any. */
  readonly submitter?: DomElement | null;
}

/** The members of a `<form>` the widgets use. */
export interface DomForm extends DomElement {
  /** Its fields, by name. */
  readonly elements: {
    /** The field named `name`, or a list of several. */
    namedItem: (name: string) => unknown;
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

/** The page's document; a `TypeError` where there is none (a server). */
export function pageDocument(caller: string): DomDocument {
  const page = (globalThis as { document?: DomDocument }).document;
  if (page === undefined || page === null) {
    throw new TypeError(`${caller} needs a page: there is no document here`);
  }
  return page;
}
