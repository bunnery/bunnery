import { registerDom } from "../../harness/register-dom";

/**
 * Registers happy-dom (the harness's `registerDom`) at the kit's test page
 * as a side effect of being imported, through `./dom`, ahead of React and
 * Testing Library. Every test file that reaches it calls `setupDom()`
 * (`__tests__/harness/domLeak.test.ts`).
 */

/** The URL the kit's DOM tests start at: a page of no UI in particular. */
export const DOM_URL = "http://localhost/kit";

registerDom(DOM_URL);
