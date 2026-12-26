/**
 * The app's `.env.example`, and the optional `.env`, written from the keys
 * each part of the app reads. Every key has a comment block saying what
 * reads it, whether it is required, its values and an example; no secret
 * ever gets a value.
 */

/** Whether a key must be set. */
export type EnvRequirement =
  /** The app refuses to start without it. */
  | { readonly kind: "required" }
  /** Unset, the app uses `default`. */
  | { readonly kind: "optional"; readonly default: string }
  /** Unset, nothing is used: the feature it configures stays off. */
  | { readonly kind: "optional-off"; readonly unset: string }
  /** Required only when `when` holds. */
  | { readonly kind: "required-when"; readonly when: string };

/** One key the app reads. */
export interface EnvKey {
  /** The key. */
  readonly name: string;
  /** What reads it and what changes when it is set, in one or two sentences. */
  readonly description: string;
  /** Whether it must be set. */
  readonly requirement: EnvRequirement;
  /** The allowed values, or their format. */
  readonly values: string;
  /** An example value in the exact format the app checks; for a secret, a placeholder. */
  readonly example: string;
  /**
   * Whether it is a secret: its value is never written, in `.env.example`
   * or in `.env`, and `description` says how to make one.
   */
  readonly secret?: boolean;
  /**
   * The value `.env` gets, when one is written: by default an optional
   * key's default, and nothing for any other key.
   */
  readonly local?: string;
}

/** A titled group of keys. */
export interface EnvSection {
  /** The section's heading, such as `App`. */
  readonly title: string;
  /** Its keys, in order. */
  readonly keys: readonly EnvKey[];
}

/** The total width of a section heading's line. */
const HEADING_WIDTH = 72;

/** The requirement line of a key's block. */
function requirementLine(requirement: EnvRequirement): string {
  switch (requirement.kind) {
    case "required":
      return "Required";
    case "optional":
      return `Optional (default: ${requirement.default})`;
    case "optional-off":
      return `Optional (default: none; ${requirement.unset})`;
    case "required-when":
      return `Required when ${requirement.when}`;
  }
}

/** The value `.env` gets for `key`. */
function localValue(key: EnvKey): string {
  if (key.secret) return "";
  if (key.local !== undefined) return key.local;
  return key.requirement.kind === "optional" ? key.requirement.default : "";
}

/** Renders the sections, with each key's value from `value`. */
function render(
  sections: readonly EnvSection[],
  intro: readonly string[],
  value: (key: EnvKey) => string,
): string {
  const lines = [...intro];
  sections.forEach((section, index) => {
    const head = `# ── ${index + 1}. ${section.title} `;
    lines.push("", head.padEnd(HEADING_WIDTH, "─"));
    for (const key of section.keys) {
      lines.push(
        "",
        ...key.description.split("\n").map((line) => `# ${line}`),
        `# ${requirementLine(key.requirement)}`,
        `# Values: ${key.values}`,
        `# Example: ${key.example}`,
        `${key.name}=${value(key)}`,
      );
    }
  });
  return `${lines.join("\n")}\n`;
}

/** The `.env.example` for `sections`: every value empty, every key documented. */
export function renderEnvExample(sections: readonly EnvSection[]): string {
  return render(
    sections,
    [
      "# Every setting the app reads (src/env.ts checks them at start).",
      "# Copy this file to .env and fill in what your machine needs; never commit .env.",
    ],
    () => "",
  );
}

/**
 * The `.env` for `sections`: the same blocks, with each optional key's
 * default filled in and every other key, every secret above all, left empty.
 */
export function renderEnv(sections: readonly EnvSection[]): string {
  return render(
    sections,
    [
      "# This machine's settings, read by the app at start (src/env.ts checks them).",
      "# Never commit this file: .env.example is the shared copy.",
    ],
    localValue,
  );
}

/** Every key of `sections`, in order. */
export function envKeys(sections: readonly EnvSection[]): string[] {
  return sections.flatMap((section) => section.keys.map((key) => key.name));
}
