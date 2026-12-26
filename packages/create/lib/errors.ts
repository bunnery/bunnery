/**
 * The one error the scaffold throws: a refusal made before anything is
 * written, saying what was wrong and how to go on.
 */

/** Why a scaffold was refused. */
export type ScaffoldErrorCode =
  /** A name given to `base`, `modules` or `without` is not one of the table's. */
  | "unknown-name"
  /** The modules chosen cannot work together, or a module cannot work without a part of the core left out. */
  | "refused-set"
  /** The target directory has files in it, and `force` was not given. */
  | "not-empty"
  /** The target is a file, or a path the scaffold will not write under. */
  | "bad-directory"
  /** A module is in the table but cannot be scaffolded by this version. */
  | "not-available";

/** A scaffold refused before anything was written. */
export class ScaffoldError extends Error {
  /** Why it was refused. */
  public readonly code: ScaffoldErrorCode;

  /**
   * @param code Why it was refused.
   * @param message What was wrong and how to go on, in plain sentences.
   */
  constructor(code: ScaffoldErrorCode, message: string) {
    super(message);
    this.name = "ScaffoldError";
    this.code = code;
  }
}
