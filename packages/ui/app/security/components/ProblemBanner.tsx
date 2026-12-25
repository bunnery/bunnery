/** The kit's inline error, recognising this app's `ApiError` and wording its problems by code. */
import type { ProblemBannerProps } from "../../kit/components/ProblemBanner";
import { ProblemBanner as KitProblemBanner } from "../../kit/components/ProblemBanner";
import { isApiError } from "../api/errors";
import { useDescribeSecurityProblems } from "../problemWords";

export type { ProblemBannerProps };

/** Shows a failure inline, in a panel or a dialog. */
export function ProblemBanner(props: ProblemBannerProps) {
  return (
    <KitProblemBanner
      {...props}
      isApiError={isApiError}
      describe={useDescribeSecurityProblems()}
    />
  );
}
