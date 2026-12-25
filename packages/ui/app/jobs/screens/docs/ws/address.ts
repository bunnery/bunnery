import type { WsAddressOptions } from "@bunnery/ui/docs/embed";
import {
  encodeJobId,
  MAX_NAME_LENGTH,
  NAME_PARAM_PATTERN,
} from "@bunnery/jobs/api/contract";
import { getText } from "../../../../kit/i18n";
import { DOCS_WS_TEXT } from "../text";

/**
 * The contract's own rules for the WebSocket reference's try-it, injected
 * into the package's machinery: queue/runner names follow the contract's
 * name rule, a job id is anything (it is escaped), and a job id is escaped
 * exactly as the live client names job channels (`liveChannels.job`).
 */

/** How a queue or runner name must look (the contract's `NAME_PARAM_PATTERN`). */
const NAME_PATTERN = new RegExp(NAME_PARAM_PATTERN);

/**
 * The reference's address options: the contract's rule, wording and job-id
 * escaping. The wording is read when it is shown, in the locale shown.
 */
export const JOBS_ADDRESS: WsAddressOptions = {
  nameRule: (name, value) => {
    if (name === "jobId") {
      return null;
    }
    return value.length <= MAX_NAME_LENGTH && NAME_PATTERN.test(value)
      ? null
      : getText(DOCS_WS_TEXT)("nameProblem", { max: MAX_NAME_LENGTH });
  },
  patternText: {
    get [NAME_PARAM_PATTERN]() {
      return getText(DOCS_WS_TEXT)("namePattern");
    },
  },
  escapeValue: (name, value) => (name === "jobId" ? encodeJobId(value) : value),
};
