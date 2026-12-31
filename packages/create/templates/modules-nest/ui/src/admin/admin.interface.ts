/** Where a console sends a browser that is not signed in: the sign-in page, which comes back after. */
export interface SignInRedirect {
  /** The sign-in page's path. */
  readonly redirectTo: string;
  /** The query parameter carrying the page to come back to. */
  readonly returnParam: string;
}
