import { setupDom as setupHarnessDom } from "../../harness/dom";
import { DOM_URL } from "./register-dom";

/**
 * The kit's own DOM tests (its components, apart from any UI): the harness
 * (`__tests__/harness/dom.ts`) at {@link DOM_URL}. Test files take `render`,
 * `fireEvent`, … from here, never from `@testing-library/react` or
 * `react-dom` themselves.
 */

export {
  act,
  cleanup,
  fireEvent,
  LOADED,
  page,
  render,
  visit,
  waitFor,
  within,
} from "../../harness/dom";
export { DOM_URL };

/**
 * Installs the DOM for the calling test file (the harness's `setupDom`, at
 * {@link DOM_URL}). Call once at the top level of every DOM test file.
 */
export function setupDom(options: { locale?: string } = {}): void {
  setupHarnessDom({
    ...options,
    url: DOM_URL,
  });
}
