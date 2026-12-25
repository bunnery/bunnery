#!/usr/bin/env bun
/**
 * `bunnery-i18n`: an app's messages from the command line, on Bun.
 *
 * - `extract <entry…> [--out dir] [--format json|ndjson]`: the English of
 *   every `defineMessages()` catalogue the entries reach, each message's
 *   JSDoc as its note.
 * - `check [<entry…>] [--locales dir]`: every translation file against the
 *   English.
 * - `types <entry…> --out file`: the keys' union and text type.
 * - `pseudo --locale en-XA|ar-XB [--locales dir]`: a pseudo-locale file.
 * - `translate [<entry…>] --to <locale> --config file [--locales dir]`: the
 *   missing messages of one locale, machine-translated into its file, for a
 *   person to review, each recorded in `<locale>.machine.json`; `check`
 *   counts those no one has changed since.
 *
 * It runs only when executed, never on import.
 */
import type { EnglishEntry } from "../core/define";
import type { I18nOptions } from "../i18n";
import type { EnglishFormat } from "./files";
import type { ScannedMessage } from "./scan";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { defineMessages } from "../core/define";
import { canonicalLocale } from "../core/locale";
import { createI18n } from "../i18n";
import { internalsOf } from "../internals";
import { pseudoMessages, PSEUDO_LOCALES } from "../pseudo/index";
import { localeProblems } from "./check";
import {
  englishFiles,
  jsonText,
  machineFile,
  machineRecords,
  readObject,
  translationsIn,
  typesModule,
  unreviewed,
} from "./files";
import { scanMessages } from "./scan";

/** How the command is used, printed for `--help` and a wrong call. */
export const USAGE = `usage: bunnery-i18n <command> [options]

  extract <entry…> [--out dir] [--format json|ndjson]
      write the English of the catalogues the entries reach (default: locales/en.json and en.notes.json)
  check [<entry…>] [--locales dir]
      check every <locale>.json against the English (the entries', else <dir>/en.json),
      and count the machine translations no one has changed
  types <entry…> --out file
      write the type of the keys (MessageKey) and of the text (MessageText)
  pseudo --locale en-XA|ar-XB [--locales dir]
      write a pseudo-locale made from <dir>/en.json
  translate [<entry…>] --to <locale> --config file [--locales dir]
      machine-translate the messages <dir>/<locale>.json lacks, recorded in <locale>.machine.json;
      the config's default export is { translate, limits }

  --locales and --out default to ./locales.`;

/** A refusal of the command line, printed without a stack. */
export class UsageError extends Error {
  /** The exit status it ends with: 2 for a wrong call. */
  readonly status = 2;
}

/** A call's words: its command, its positional arguments and its options. */
export interface Parsed {
  /** The command. */
  readonly command: string | undefined;
  /** The positional arguments after it. */
  readonly positional: readonly string[];
  /** Each `--name value` or `--name=value`. */
  readonly options: ReadonlyMap<string, string>;
}

/** The options each command takes. */
const OPTIONS: Readonly<Record<string, readonly string[]>> = {
  extract: ["out", "format"],
  check: ["locales"],
  types: ["out"],
  pseudo: ["locale", "locales"],
  translate: ["to", "config", "locales"],
};

/** Reads `argv` (after the program's name). @throws A {@link UsageError} for an option the command does not take or one without a value. */
export function parseArgs(argv: readonly string[]): Parsed {
  const [command, ...rest] = argv;
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!;
    if (!word.startsWith("--")) {
      positional.push(word);
      continue;
    }
    const equals = word.indexOf("=");
    const name = word.slice(2, equals === -1 ? undefined : equals);
    const value = equals === -1 ? rest[++i] : word.slice(equals + 1);
    if (command !== undefined && !(OPTIONS[command] ?? []).includes(name)) {
      throw new UsageError(`${command} takes no --${name}`);
    }
    if (value === undefined || value === "") {
      throw new UsageError(`--${name} needs a value`);
    }
    options.set(name, value);
  }
  return { command, positional, options };
}

/** Where the command reads and writes, and what it prints. */
export interface RunContext {
  /** The directory relative paths start from. Default: the process's. */
  readonly cwd?: string;
  /** Prints a line of output. Default: standard output. */
  readonly out?: (line: string) => void;
  /** Prints a line about a problem. Default: standard error. */
  readonly err?: (line: string) => void;
}

/** Writes `text` to `file`, making its directory. */
function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The English of `entries` as messages, or that of `<dir>/en.json` and its notes when there are none. */
function englishOf(
  entries: readonly string[],
  dir: string,
  cwd: string,
): Map<string, ScannedMessage> {
  if (entries.length > 0) {
    return scanMessages(
      entries.map((entry) => resolve(cwd, entry)),
      cwd,
    );
  }
  const file = join(dir, "en.json");
  if (!existsSync(file)) {
    throw new UsageError(
      `${file} does not exist: name the app's entries, or run extract first`,
    );
  }
  const english = readObject(file);
  const notesFile = join(dir, "en.notes.json");
  const notes = existsSync(notesFile) ? readObject(notesFile) : {};
  const out = new Map<string, ScannedMessage>();
  for (const [key, value] of Object.entries(english)) {
    if (typeof value !== "string") {
      throw new TypeError(`${file}: ${key} is not a string`);
    }
    const note = notes[key];
    out.set(key, {
      key,
      english: value,
      note: typeof note === "string" ? note : "",
      file,
    });
  }
  return out;
}

/** The catalogues that hold `messages`, one per namespace, for an instance. */
function cataloguesOf(
  messages: ReadonlyMap<string, ScannedMessage>,
): ReturnType<typeof defineMessages>[] {
  const byNamespace = new Map<string, Record<string, string>>();
  for (const { key, english } of messages.values()) {
    const dot = key.lastIndexOf(".");
    const namespace = key.slice(0, dot);
    let group = byNamespace.get(namespace);
    if (group === undefined) {
      group = {};
      byNamespace.set(namespace, group);
    }
    group[key.slice(dot + 1)] = english;
  }
  return [...byNamespace].map(([namespace, group]) =>
    defineMessages(namespace, group),
  );
}

/** What a `--config` module's default export gives `translate`. */
type TranslateConfig = Pick<I18nOptions, "translate" | "limits">;

/** Loads a `--config` module. @throws A {@link UsageError} when it has no `translate`. */
async function configOf(file: string): Promise<TranslateConfig> {
  const loaded = (await import(file)) as { default?: unknown };
  const config = loaded.default as Partial<TranslateConfig> | undefined;
  const translate = config?.translate as unknown;
  if (
    typeof translate !== "function" &&
    typeof (translate as { translate?: unknown } | undefined)?.translate !==
      "function"
  ) {
    throw new UsageError(
      `${file}: its default export must be { translate, limits? }, translate a function or an object with a translate function`,
    );
  }
  return { translate: config!.translate, limits: config!.limits };
}

/** Runs one call. Resolves with its exit status: 0 done, 1 problems found, 2 a wrong call. */
export async function run(
  argv: readonly string[],
  context: RunContext = {},
): Promise<number> {
  const cwd = context.cwd ?? process.cwd();
  const out = context.out ?? ((line: string) => console.log(line));
  const err = context.err ?? ((line: string) => console.error(line));
  try {
    const { command, positional, options } = parseArgs(argv);
    const dirOption = (name: string): string =>
      resolve(cwd, options.get(name) ?? "locales");
    switch (command) {
      case "extract": {
        if (positional.length === 0)
          throw new UsageError("extract needs an entry");
        const format = (options.get("format") ?? "json") as EnglishFormat;
        if (format !== "json" && format !== "ndjson") {
          throw new UsageError("--format is json or ndjson");
        }
        const messages = englishOf(positional, "", cwd);
        const dir = dirOption("out");
        for (const [name, text] of englishFiles(messages, format)) {
          write(join(dir, name), text);
        }
        out(`${messages.size} messages written to ${dir}`);
        return 0;
      }
      case "check": {
        const dir = dirOption("locales");
        const english = englishOf(positional, dir, cwd);
        const problems: string[] = [];
        if (positional.length > 0) {
          const expected = englishFiles(english, "json").get("en.json")!;
          const file = join(dir, "en.json");
          if (existsSync(file) && readFileSync(file, "utf8") !== expected) {
            problems.push(`${file} is stale: run extract`);
          }
        }
        const texts = new Map(
          [...english].map(([key, message]) => [key, message.english]),
        );
        const locales = translationsIn(dir);
        for (const [locale, translations] of locales) {
          problems.push(...localeProblems(locale, translations, texts));
          const machine = unreviewed(
            translations,
            machineRecords(dir, locale),
          ).filter((key) => texts.has(key)).length;
          if (machine > 0) {
            out(
              `${locale}: ${machine} of ${texts.size} messages are machine translations no one has changed (${machineFile(dir, locale)})`,
            );
          }
        }
        for (const problem of problems) err(problem);
        out(
          problems.length === 0
            ? `${locales.size} locale(s), ${texts.size} messages: no problem`
            : `${problems.length} problem(s)`,
        );
        return problems.length === 0 ? 0 : 1;
      }
      case "types": {
        if (positional.length === 0)
          throw new UsageError("types needs an entry");
        const file = options.get("out");
        if (file === undefined) throw new UsageError("types needs --out");
        const messages = englishOf(positional, "", cwd);
        write(
          resolve(cwd, file),
          typesModule(messages, `bunnery-i18n ${argv.join(" ")}`),
        );
        out(`${messages.size} keys written to ${file}`);
        return 0;
      }
      case "pseudo": {
        const locale = options.get("locale");
        if (!PSEUDO_LOCALES.includes(locale as "en-XA")) {
          throw new UsageError("--locale is en-XA or ar-XB");
        }
        const dir = dirOption("locales");
        const english = englishOf([], dir, cwd);
        const messages = pseudoMessages(
          Object.fromEntries(
            [...english].map(([key, message]) => [key, message.english]),
          ),
          locale as "en-XA" | "ar-XB",
        );
        write(join(dir, `${locale}.json`), jsonText(messages));
        out(
          `${english.size} messages written to ${join(dir, `${locale}.json`)}`,
        );
        return 0;
      }
      case "translate": {
        const to = canonicalLocale(options.get("to") ?? "");
        if (to === undefined || to.split("-")[0] === "en") {
          throw new UsageError("--to needs a language tag other than English");
        }
        const configFile = options.get("config");
        if (configFile === undefined)
          throw new UsageError("translate needs --config");
        const config = await configOf(resolve(cwd, configFile));
        const dir = dirOption("locales");
        const english = englishOf(positional, dir, cwd);
        const file = join(dir, `${to}.json`);
        const existing = existsSync(file) ? readObject(file) : {};
        const missing = [...english.values()].filter(
          (message) => typeof existing[message.key] !== "string",
        );
        const entries: EnglishEntry[] = missing.map((message) =>
          message.note === ""
            ? { key: message.key, message: message.english }
            : {
                key: message.key,
                message: message.english,
                note: message.note,
              },
        );
        const i18n = createI18n({
          catalogues: cataloguesOf(english),
          locales: ["en", to],
          translate: config.translate,
          limits: config.limits,
          messages: {
            [to]: (lang, helpers) => helpers.translate(entries, lang),
          },
        });
        try {
          await internalsOf(i18n)!.loaded(to);
          const translated = internalsOf(i18n)!.messagesOf(to);
          const merged: Record<string, unknown> = { ...existing };
          for (const [key, value] of Object.entries(translated)) {
            if (typeof merged[key] !== "string") merged[key] = value;
          }
          const sorted = Object.fromEntries(
            Object.entries(merged).toSorted(([a], [b]) => (a < b ? -1 : 1)),
          );
          write(file, jsonText(sorted));
          const added = Object.keys(translated).filter(
            (key) => typeof existing[key] !== "string",
          );
          const records = { ...machineRecords(dir, to) };
          const translator = config.translate as
            { readonly name?: string } | ((...args: never[]) => unknown);
          const name =
            typeof translator === "function"
              ? translator.name || "function"
              : (translator.name ?? "unknown");
          const at = new Date().toISOString();
          for (const key of added) {
            records[key] = { value: translated[key]!, translator: name, at };
          }
          write(
            machineFile(dir, to),
            jsonText(
              Object.fromEntries(
                Object.entries(records).toSorted(([a], [b]) =>
                  a < b ? -1 : 1,
                ),
              ),
            ),
          );
          out(
            `${added.length} of ${missing.length} missing messages translated into ${file}; review them before committing`,
          );
          return added.length === missing.length ? 0 : 1;
        } finally {
          i18n.close();
        }
      }
      case undefined:
      case "--help":
      case "help":
        out(USAGE);
        return command === undefined ? 2 : 0;
      default:
        throw new UsageError(`unknown command ${command}`);
    }
  } catch (error) {
    err(`bunnery-i18n: ${(error as Error).message}`);
    if (error instanceof UsageError) {
      err(USAGE);
      return error.status;
    }
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2));
}
