/**
 * The Partners screens' loading shapes: a client's page (its rules and a
 * credentials card) and a form (cards of label and input pairs), each in
 * the shape of what comes, so nothing jumps when the content arrives. They
 * are a live `status` named by the loading text, and fade out as the
 * content comes (`revealOnLeave`, instant with reduced motion).
 */
import { revealOnLeave } from "../../../kit/components/reveal";

/** Props of the skeletons. */
export interface PartnerSkeletonProps {
  /** What is loading, for screen readers ("Loading the partner client"). */
  label: string;
  /** The test id. */
  testId: string;
}

/** A client's page while it loads: its rules, then one credentials card. */
export function PartnerDetailSkeleton({ label, testId }: PartnerSkeletonProps) {
  return (
    <div
      ref={revealOnLeave}
      className="partner-stack"
      data-testid={testId}
      aria-busy="true"
      aria-label={label}
      role="status"
    >
      <div className="card partner-skeleton-card">
        <span className="skeleton skeleton-line skeleton-line--wide" />
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className="partner-skeleton-pair"
          >
            <span className="skeleton skeleton-line partner-skeleton-short" />
            <span className="skeleton skeleton-line" />
          </div>
        ))}
      </div>
      <div className="card partner-skeleton-card">
        <span className="skeleton skeleton-line skeleton-line--wide" />
        <span className="skeleton partner-skeleton-timeline" />
        {[0, 1].map((row) => (
          <div
            key={row}
            className="partner-skeleton-pair"
          >
            <span className="skeleton skeleton-line partner-skeleton-short" />
            <span className="skeleton skeleton-line" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A form while it loads: `cards` cards of `fields` label and input pairs each. */
export function PartnerFormSkeleton({
  label,
  testId,
  cards = 3,
  fields = 2,
}: PartnerSkeletonProps & {
  /** How many cards. Default 3. */
  cards?: number;
  /** How many fields a card. Default 2. */
  fields?: number;
}) {
  return (
    <div
      ref={revealOnLeave}
      className="partner-form"
      data-testid={testId}
      aria-busy="true"
      aria-label={label}
      role="status"
    >
      {Array.from({ length: cards }, (_, card) => (
        <div
          key={card}
          className="card partner-skeleton-card"
        >
          <span className="skeleton skeleton-line skeleton-line--wide" />
          {Array.from({ length: fields }, (_, field) => (
            <div
              key={field}
              className="skeleton-field"
            >
              <span className="skeleton skeleton-line partner-skeleton-short" />
              <span className="skeleton partner-skeleton-input" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
