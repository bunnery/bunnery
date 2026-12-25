/**
 * Checks the `idleText` option of `securityUi()` and `mountSecurityUi()`:
 * the kit's check ({@link resolveIdleText}), shared with
 * `mountIdleTimeout()`. No runtime import beyond it: the mount, in the
 * browser, runs it too, with its own error.
 */
export { idleTextDeprecation, resolveIdleText } from "../kit/browser/idleText";
