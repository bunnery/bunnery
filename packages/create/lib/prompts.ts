/**
 * The questions the command asks at a terminal, drawn by `@clack/prompts`.
 * The library is imported only here, and this module only when there is a
 * question to ask, so a run with every answer given never loads it.
 */
import type { BaseName, ModuleName } from "./modules";
import { BASES, MODULES } from "./modules";

/** What a question answers when the person cancels it (Ctrl+C or Escape). */
export const CANCELLED: unique symbol = Symbol("cancelled");

/** An answer, or {@link CANCELLED}. */
export type Answer<T> = T | typeof CANCELLED;

/** A running step's line, which ends as done or failed. */
export interface Progress {
  /** Ends the step as done. */
  readonly done: (message: string) => void;
  /** Ends the step as failed. */
  readonly failed: (message: string) => void;
}

/** The questions, and the frame they are drawn in. */
export interface Prompter {
  /** Opens the frame. */
  readonly intro: (title: string) => void;
  /** Asks for the directory. */
  readonly directory: (initial: string) => Promise<Answer<string>>;
  /** Asks for the base. */
  readonly base: () => Promise<Answer<BaseName>>;
  /** Asks which packages to add; none is an answer. */
  readonly modules: () => Promise<Answer<ModuleName[]>>;
  /** Asks a yes-or-no question. */
  readonly confirm: (
    message: string,
    initial: boolean,
  ) => Promise<Answer<boolean>>;
  /** Shows a running step. */
  readonly progress: (message: string) => Progress;
  /** Shows a note with a title. */
  readonly note: (text: string, title: string) => void;
  /** Closes the frame after a cancel. */
  readonly cancel: (message: string) => void;
  /** Closes the frame. */
  readonly outro: (message: string) => void;
}

/** Whether `name` is usable as a directory and a package name, or what to fix. */
export function checkDirectoryAnswer(name: string): string | undefined {
  const value = name.trim();
  if (value === "") return "Give a directory, such as my-app.";
  if (value.split(/[/\\]/).includes(".."))
    return 'Give a directory under this one, without "..".';
  return undefined;
}

/** The prompter on `@clack/prompts`, loaded now. */
export async function clackPrompter(): Promise<Prompter> {
  const clack = await import("@clack/prompts");
  // A prompt answers a symbol only when it is cancelled (clack's isCancel).
  const answer = <T extends boolean | string | readonly string[]>(
    value: T | symbol,
  ): Answer<T> => (typeof value === "symbol" ? CANCELLED : value);
  return {
    intro: (title) => clack.intro(title),
    directory: async (initial) =>
      answer<string>(
        await clack.text({
          message: "Where should the app go?",
          placeholder: initial,
          defaultValue: initial,
          validate: (value) =>
            value === undefined || value === ""
              ? undefined
              : checkDirectoryAnswer(value),
        }),
      ),
    base: async () =>
      answer<BaseName>(
        await clack.select<BaseName>({
          message: "Which base?",
          initialValue: "common",
          options: BASES.map((base) => ({
            value: base.name,
            label: base.name,
            hint: base.summary,
          })),
        }),
      ),
    modules: async () =>
      answer<ModuleName[]>(
        await clack.multiselect<ModuleName>({
          message: "Add any packages? (space to choose, enter when done)",
          required: false,
          options: MODULES.map((module) => ({
            value: module.name,
            label: module.name,
            hint: module.summary,
          })),
        }),
      ),
    confirm: async (message, initial) =>
      answer<boolean>(await clack.confirm({ message, initialValue: initial })),
    progress: (message) => {
      const spin = clack.spinner();
      spin.start(message);
      return {
        done: (text) => spin.stop(text),
        failed: (text) => spin.error(text),
      };
    },
    note: (text, title) => clack.note(text, title),
    cancel: (message) => clack.cancel(message),
    outro: (message) => clack.outro(message),
  };
}
