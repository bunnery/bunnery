import type { ProblemBannerProps } from "../../kit/components/ProblemBanner";
import { ProblemBanner as KitProblemBanner } from "../../kit/components/ProblemBanner";
import { isApiError } from "../api/errors";
import { useDescribeJobsProblems } from "../problemWords";

export type { ProblemBannerProps };

/**
 * The kit's inline error (`app/kit/components/ProblemBanner.tsx`),
 * recognising the jobs UI's own `ApiError` (`../api/errors`).
 */
export function ProblemBanner(props: ProblemBannerProps) {
  return (
    <KitProblemBanner
      {...props}
      isApiError={isApiError}
      describe={useDescribeJobsProblems()}
    />
  );
}
