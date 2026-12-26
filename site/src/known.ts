/**
 * Pages that fell short of a rule in `standards.ts` on the day the rule
 * arrived. Each list only shrinks: a page not on it fails on its first
 * finding, and a listed page that passes fails until its line is deleted.
 * Fix a page rather than add it here.
 */
export const KNOWN = {
  /** Descriptions of 120 to 139 letters. */
  shortDescriptions: [
    "/ai-agents/",
    "/auth/protecting-routes/",
    "/auth/reference/client/",
    "/auth/reference/database/",
    "/auth/reference/install/",
    "/auth/typed-client/",
    "/cache/expiry/",
    "/cache/get-and-set/",
    "/cache/reference/api/",
    "/cache/reference/values/",
    "/common/reference/websockets/",
    "/encryption/how-to/encrypt-a-channel/",
    "/encryption/mistakes/",
    "/encryption/reference/decrypting/",
    "/encryption/reference/format/",
    "/encryption/reference/install/",
    "/encryption/reference/keys/",
    "/jobs/flows/",
    "/jobs/queues/",
    "/jobs/reference/management-api/",
    "/jobs/reference/queues/",
    "/jobs/reference/schedules/",
    "/jobs/schedules/",
    "/jobs/workers/",
    "/nest/reference/cache/",
    "/nest/reference/defence/",
    "/nest/reference/install/",
    "/nest/reference/jobs-api/",
    "/security/allow-and-deny/",
    "/security/how-to/add-a-captcha-to-a-form/",
    "/security/how-to/captcha-after-failed-sign-ins/",
    "/security/reference/sign-in/",
    "/signatures/reference/building-blocks/",
    "/signatures/reference/verifying/",
    "/sql/reference/cursors/",
    "/sql/reference/schemas/",
    "/ui/reference/docs/",
    "/ui/reference/install/",
    "/ui/reference/serving/",
    "/ui/reference/sign-in/",
    "/words/",
  ] as string[],
  /** Titles under 25 letters. */
  shortTitles: [] as string[],
  /** Descriptions that are their title with a few words added. */
  paddedDescriptions: [] as string[],
  /** Guides with no `## Next` and a link under it. */
  guidesWithoutNext: [
    "/client/how-to/bundle-arktype-schemas/",
    "/encryption/how-to/keep-a-value-encrypted/",
    "/jobs/how-to/watch-live-events/",
    "/nest/how-to/add-sign-in-pages/",
    "/sql/how-to/check-the-schema-in-ci/",
    "/sql/how-to/use-your-own-error-class/",
    "/ui/how-to/add-sign-in-pages/",
    "/ui/how-to/add-your-own-sign-up-fields/",
    "/ui/how-to/brand-the-sign-in-pages/",
    "/ui/how-to/send-sign-in-emails/",
    "/ui/how-to/send-visitors-to-sign-in/",
    "/ui/how-to/sign-in-inside-your-react-app/",
    "/ui/how-to/translate-a-dashboard/",
  ] as string[],
  /** Pages whose code imports a package their text links to no page of. */
  unlinkedPackages: ["/auth/idle-timeout/"] as string[],
  /** Guides whose code imports other packages and not their section's. */
  codeOutsideItsSection: [] as string[],
  /** Pairs of pages, as `"<url> <url>"` in order, whose titles have the same search words. */
  sameSearch: [] as string[],
};
